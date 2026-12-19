import { randomUUID } from 'node:crypto';

import type { ClientSession, Collection } from 'mongodb';

import { failure } from './budget';
import type { Bundle } from './build';
import type { FeedSamples } from './feed';
import { GuestRefused, hasRuntimeCapacity, isolate } from './isolate';
import { openStorage, StoreConflict, type StorageDB } from './persistence';
import type { Repository } from './store';
import { observe, type Journal } from './trace';

export const leaseMs = 2400;
export type Release = {
    _id: string;
    project: string;
    source: string;
    pack?: string;
    configVersion?: number;
    artifact: string;
    stage: string;
    approvedBy: string;
    created: Date;
    services?: import('~/lib/workspace').Settings['services'];
    boundTasks?: string[];
    tasks: string[];
    backend: boolean;
};
export type Minute = {
    at: number;
    writes: number;
    errors: number;
    peakMs: number;
    totalMs: number;
    backlog: number;
    generation: number;
};
// Update the latest minute atomically with the fenced checkpoint. Keep a
// bounded window on each run without adding a polling writer or another lease.
function historySample(error: boolean) {
    const last = (field: string) => ({ $ifNull: ['$$last.' + field, 0] });
    const previous = (field: string) => ({ $cond: ['$$same', last(field), 0] });
    const duration = { $max: [0, { $subtract: ['$$NOW', { $ifNull: ['$claimed', '$$NOW'] }] }] };
    return {
        $let: {
            vars: {
                last: { $arrayElemAt: [{ $ifNull: ['$history', []] }, -1] },
                minute: { $toLong: { $dateTrunc: { date: '$$NOW', unit: 'minute' } } }
            },
            in: {
                $let: {
                    vars: { same: { $eq: ['$$last.at', '$$minute'] } },
                    in: {
                        $slice: [
                            {
                                $concatArrays: [
                                    {
                                        $filter: {
                                            input: { $ifNull: ['$history', []] },
                                            as: 'bucket',
                                            cond: {
                                                $and: [
                                                    { $lt: ['$$bucket.at', '$$minute'] },
                                                    {
                                                        $gt: [
                                                            '$$bucket.at',
                                                            { $subtract: ['$$minute', 3600000] }
                                                        ]
                                                    }
                                                ]
                                            }
                                        }
                                    },
                                    [
                                        {
                                            at: '$$minute',
                                            writes: { $add: [previous('writes'), 1] },
                                            errors: { $add: [previous('errors'), error ? 1 : 0] },
                                            totalMs: { $add: [previous('totalMs'), duration] },
                                            peakMs: { $max: [previous('peakMs'), duration] },
                                            backlog: {
                                                $max: [
                                                    previous('backlog'),
                                                    { $size: { $ifNull: ['$commands', []] } }
                                                ]
                                            },
                                            generation: { $ifNull: ['$generation', 0] }
                                        }
                                    ]
                                ]
                            },
                            -60
                        ]
                    }
                }
            }
        }
    };
}
export type Run = {
    history?: Minute[];
    _id: string;
    completedGeneration?: number;
    generation?: number;
    source?: string;
    release?: string;
    contract?: number;
    operation?: string;
    status?: 'running' | 'pending' | 'retry' | 'complete' | 'cancelled' | 'ready';
    progress?: number;
    paused?: boolean;
    control?: string;
    controlVersion?: string;
    owner: string;
    workerNode?: string;
    attempt: string;
    until: Date;
    continued?: boolean;
    project?: string;
    claimed?: Date;
    resumed?: Date;
    recoveries?: number;
    durationMs?: number;
    failures?: number;
    lastFailure?: string;
    failedAt?: Date;
    due: Date;
    commands?: string[];
    receipts?: { key: string; hash: string }[];
    navigationSequence?: number;
    sequence?: number;
    state?: string;
    updated?: Date;
    error?: boolean;
};
const majority = { writeConcern: { w: 'majority' as const } };
export async function publicSnapshot(runs: Collection<Run>, commit: string, wall: string) {
    const snapshot = await runs.findOne(
        { _id: commit + ':backend:' + wall, $expr: { $gt: ['$until', '$$NOW'] } },
        { projection: { state: 1 }, readConcern: { level: 'majority' } }
    );
    return JSON.parse(snapshot?.state ?? 'null')?.public ?? null;
}
export async function claim(
    runs: Collection<Run>,
    id: string,
    owner: string,
    previous?: string,
    project?: string
) {
    const attempt = randomUUID();
    const task = id.split(':')[1] === 'task';
    const operation = randomUUID();
    const continued = {
        $and: [
            { $eq: ['$owner', owner] },
            { $eq: ['$attempt', previous ?? ''] },
            { $gt: ['$until', '$$NOW'] }
        ]
    };
    const recovery = {
        $and: [{ $ne: [{ $ifNull: ['$state', null] }, null] }, { $not: [continued] }]
    };
    try {
        const claimed = await runs.findOneAndUpdate(
            { _id: id },
            [
                {
                    $replaceWith: {
                        $cond: [
                            {
                                $and: [
                                    { $ne: [{ $ifNull: ['$paused', false] }, true] },
                                    { $ne: [{ $ifNull: ['$status', 'ready'] }, 'cancelled'] },
                                    { $lte: [{ $ifNull: ['$due', new Date(0)] }, '$$NOW'] },
                                    {
                                        $or: [
                                            {
                                                $lte: [
                                                    { $ifNull: ['$until', new Date(0)] },
                                                    '$$NOW'
                                                ]
                                            },
                                            {
                                                $and: [
                                                    { $eq: ['$owner', owner] },
                                                    { $eq: ['$attempt', previous ?? ''] }
                                                ]
                                            }
                                        ]
                                    }
                                ]
                            },
                            {
                                $mergeObjects: [
                                    '$$ROOT',
                                    {
                                        ...(task
                                            ? {
                                                  status: 'running',
                                                  // Remain cancellable across continuations and ownership changes.
                                                  controlVersion: {
                                                      $cond: [
                                                          { $eq: ['$status', 'complete'] },
                                                          randomUUID(),
                                                          {
                                                              $ifNull: [
                                                                  '$controlVersion',
                                                                  randomUUID()
                                                              ]
                                                          }
                                                      ]
                                                  },
                                                  operation: {
                                                      $cond: [
                                                          { $eq: ['$status', 'complete'] },
                                                          operation,
                                                          { $ifNull: ['$operation', operation] }
                                                      ]
                                                  },
                                                  progress: {
                                                      $cond: [
                                                          { $eq: ['$status', 'complete'] },
                                                          0,
                                                          { $ifNull: ['$progress', 0] }
                                                      ]
                                                  }
                                              }
                                            : {}),
                                        owner,
                                        workerNode: { $literal: process.env.VIZZY_NODE_ID || null },
                                        attempt,
                                        generation: {
                                            $add: [
                                                { $ifNull: ['$generation', 0] },
                                                { $cond: [continued, 0, 1] }
                                            ]
                                        },
                                        until: { $add: ['$$NOW', leaseMs] },
                                        claimed: '$$NOW',
                                        continued,
                                        ...(project ? { project: { $literal: project } } : {}),
                                        ...(id.includes(':backend:') ||
                                        id.includes(':service:') ||
                                        id.startsWith('input:')
                                            ? {
                                                  recoveries: {
                                                      $add: [
                                                          { $ifNull: ['$recoveries', 0] },
                                                          { $cond: [recovery, 1, 0] }
                                                      ]
                                                  },
                                                  resumed: {
                                                      $cond: [recovery, '$$NOW', '$resumed']
                                                  }
                                              }
                                            : {})
                                    }
                                ]
                            },
                            '$$ROOT'
                        ]
                    }
                }
            ],
            { upsert: true, returnDocument: 'after', ...majority }
        );
        return claimed?.attempt === attempt ? claimed : null;
    } catch (e) {
        if ((e as { code: number }).code === 11000) return null;
        throw e;
    }
}
// Cancellation replaces the attempt, fencing both the old checkpoint and its staged writes.
// Replaying the same control request is harmless, including after a lost acknowledgement.
export async function controlTask(
    runs: Collection<Run>,
    project: string,
    id: string,
    controlVersion: string,
    action: 'cancel' | 'restart',
    session?: ClientSession
) {
    const control = action + ':' + controlVersion;
    const saved = await runs.updateOne(
        {
            _id: id,
            project,
            controlVersion,
            status: action === 'restart' ? 'cancelled' : { $ne: 'cancelled' }
        },
        {
            $set: {
                control,
                controlVersion: randomUUID(),
                attempt: randomUUID(),
                until: new Date(0),
                due: new Date(0),
                status: action === 'cancel' ? 'cancelled' : 'ready',
                progress: 0,
                error: false
            },
            $unset: { state: '', operation: '' },
            $currentDate: { updated: true }
        },
        session ? { session } : majority
    );
    return (
        !!saved.matchedCount ||
        !!(await runs.findOne({ _id: id, project, control }, { projection: { _id: 1 }, session }))
    );
}
export async function checkpoint(
    runs: Collection<Run>,
    run: Run,
    state: unknown,
    delay: number,
    error = false,
    session?: ClientSession,
    reason?: string,
    pending = false,
    progress?: number
) {
    const result = await runs.updateOne(
        {
            _id: run._id,
            owner: run.owner,
            attempt: run.attempt,
            $expr: { $gt: ['$until', '$$NOW'] }
        },
        [
            {
                $set: {
                    ...(run._id.split(':')[1] === 'task'
                        ? {
                              status: error ? 'retry' : pending ? 'pending' : 'complete',
                              progress: error || pending ? (progress ?? run.progress ?? 0) : 100
                          }
                        : {}),
                    history: historySample(error),
                    state: { $literal: JSON.stringify(state ?? null) },
                    due: { $add: ['$$NOW', delay] },
                    until: '$$NOW',
                    updated: '$$NOW',
                    error,
                    durationMs: { $subtract: ['$$NOW', { $ifNull: ['$claimed', '$$NOW'] }] },
                    ...(reason
                        ? {
                              lastFailure: { $literal: reason },
                              failedAt: '$$NOW',
                              failures: { $add: [{ $ifNull: ['$failures', 0] }, 1] }
                          }
                        : {})
                }
            }
        ],
        session ? { session } : majority
    );
    return !!result.matchedCount;
}
// Reuse immutable builds across the wall's requests and backend ticks.
const cached = new Map<string, { bytes: number; value: Bundle }>();
let total = 0;
const pending = new Map<string, Promise<Bundle>>();
export async function readBundle(repo: Repository, hash: string): Promise<Bundle> {
    const key = repo.id + '/' + hash;
    const hit = cached.get(key);
    if (hit) return hit.value;
    const active = pending.get(key);
    if (active) return active;
    const job = repo
        .read(hash)
        .then((bytes) => {
            const value = JSON.parse(bytes.toString()) as Bundle;
            while (cached.size && (total + bytes.length > 32 * 1024 * 1024 || cached.size >= 64)) {
                const first = cached.keys().next().value!;
                total -= cached.get(first)!.bytes;
                cached.delete(first);
            }
            cached.set(key, { bytes: bytes.length, value });
            total += bytes.length;
            return value;
        })
        .finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
}

export function runKey(release: Release, kind: 'service' | 'backend' | 'task', key: string) {
    return (kind === 'service' ? release.project : release._id) + ':' + kind + ':' + key;
}
export async function yieldLease(
    runs: Collection<Run>,
    id: string,
    owner: string,
    attempt: string
) {
    return runs.updateOne(
        { _id: id, owner, attempt },
        { $set: { until: new Date(0), attempt: randomUUID() } },
        majority
    );
}
export function renewLease(
    runs: Collection<Run>,
    run: Run,
    valid: () => boolean,
    onLost: () => void
) {
    let pending = false,
        closed = false;
    const timer = setInterval(async () => {
        if (pending || closed) return;
        pending = true;
        try {
            if (
                !valid() ||
                !(
                    await runs.updateOne(
                        {
                            _id: run._id,
                            owner: run.owner,
                            attempt: run.attempt,
                            $expr: { $gt: ['$until', '$$NOW'] }
                        },
                        [{ $set: { until: { $add: ['$$NOW', leaseMs] } } }],
                        majority
                    )
                ).matchedCount
            ) {
                if (!closed) {
                    clearInterval(timer);
                    onLost();
                }
            }
        } catch {
            if (!closed) {
                clearInterval(timer);
                onLost();
            }
        } finally {
            pending = false;
        }
    }, leaseMs / 4).unref();
    return () => {
        closed = true;
        clearInterval(timer);
    };
}
export function scheduler(
    runs: Collection<Run>,
    owner: string,
    storage?: StorageDB,
    journal?: Collection<Journal>,
    eligible?: (release: Release, task: string, session?: ClientSession) => Promise<boolean>,
    options: {
        resume?: (run: Run) => unknown;
        yielded?: (id: string) => void;
        valid?: () => boolean;
        published?: (r: Release, session?: ClientSession) => Promise<boolean>;
        broadcast?: (run: Run, release: Release) => void;
    } = {}
) {
    const live = new Map<
        string,
        { vm: Awaited<ReturnType<typeof isolate>>; attempt: string; artifact: string }
    >();
    const busy = new Set<string>();
    const cancelled = new Set<string>();
    /** Lease releases still on their way to the database. */
    const releasing = new Set<Promise<void>>();
    function stop(id: string, release = true) {
        const old = live.get(id);
        old?.vm.close();
        if (old && release) {
            const yielded = yieldLease(runs, id, owner, old.attempt)
                .then(({ matchedCount }) => {
                    if (matchedCount) options.yielded?.(id);
                })
                .catch(() => {})
                .finally(() => releasing.delete(yielded));
            releasing.add(yielded);
        }
        live.delete(id);
    }
    async function executeStep(
        repo: Repository,
        release: Release,
        kind: 'task' | 'backend' | 'service',
        key: string,
        slide?: string,
        samples?: FeedSamples,
        navigation: import('~/lib/slideNavigation').SlideEvent[] = [],
        services: Record<string, unknown> = {}
    ) {
        const id = runKey(release, kind, key);
        const valid = () => !cancelled.has(id) && (options.valid?.() ?? true);
        const service = kind === 'service';
        const contract = service ? release.services?.[key]?.version : undefined;
        if (
            service &&
            (!contract || !storage || !options.published || !(await options.published(release)))
        )
            return;
        if (live.has(id) && live.get(id)?.artifact !== release.artifact) stop(id);
        if (!valid()) return;
        if (!live.has(id) && !hasRuntimeCapacity(repo.id, kind !== 'task' ? 'backend' : 'request'))
            return;
        const run = await claim(runs, id, owner, live.get(id)?.attempt, repo.id);
        if (!run) {
            stop(id);
            return;
        }
        if (!run.continued) stop(id);
        let lost = false;
        const end = renewLease(runs, run, valid, () => {
            lost = true;
            stop(id);
        });
        const state =
            run.state && (!service || contract === run.contract)
                ? ((service ? options.resume?.(run) : undefined) ?? JSON.parse(run.state))
                : undefined;
        try {
            const bundle = await readBundle(repo, release.artifact);
            if (!valid() || lost) return;
            const program = bundle.programs.find(
                (p) => p.kind === kind && (kind === 'backend' || p.name === key)
            );
            if (!program) throw Error('Missing entry');
            const listener = observe(journal, repo.id, program, release.artifact, key);
            if (program.storage && !storage) throw Error('Missing storage');
            const store =
                program.storage && storage
                    ? await openStorage(storage, repo.id, kind === 'backend' ? key : undefined)
                    : undefined;
            async function execute(vm: Awaited<ReturnType<typeof isolate>>, ...args: unknown[]) {
                if (store) return store.prepare(await vm.invoke(...args, store.records));
                return {
                    result: await vm.invoke(...args),
                    save: (fn: (session?: ClientSession) => Promise<boolean>) => fn()
                };
            }
            if (kind === 'task') {
                const vm = await isolate(program.code, repo.id, 'request', listener);
                try {
                    const { result: output, save } = await execute(
                        vm,
                        { task: key, run: id, operation: run.operation },
                        state
                    );
                    const pending =
                        output && typeof output === 'object' && 'continueWith' in output;
                    const progress = pending
                        ? (output as { progress?: number }).progress
                        : undefined;
                    if (
                        progress !== undefined &&
                        (!Number.isInteger(progress) || progress < 0 || progress > 100)
                    )
                        throw Error('Expected progress from 0 to 100');
                    const commitStep = async (session?: ClientSession) => {
                        if (!valid() || lost) return false;
                        if (eligible && !(await eligible(release, key, session))) return false;
                        return checkpoint(
                            runs,
                            run,
                            pending ? output.continueWith : output,
                            pending ? 1000 : bundle.schedules[key] * 1000,
                            false,
                            session,
                            undefined,
                            !!pending,
                            progress
                        );
                    };
                    // A task with no store writes still needs publication fencing.
                    await save((session) =>
                        session || !eligible || !storage
                            ? commitStep(session)
                            : storage.client.withSession((tx) =>
                                  tx.withTransaction(() => commitStep(tx), majority)
                              )
                    );
                } finally {
                    vm.close();
                }
            } else {
                let session = live.get(id);
                if (!session) {
                    // isolate() enforces the supervisor and per-project budgets, including reserved request slots.
                    session = {
                        vm: await isolate(program.code, repo.id, 'backend', listener),
                        attempt: run.attempt,
                        artifact: release.artifact
                    };
                    live.set(id, session);
                }
                const starting = session.attempt === run.attempt;
                session.attempt = run.attempt;
                if (lost || !valid()) return;
                if (service && !(await options.published!(release))) {
                    stop(id);
                    return;
                }
                const commands = run.commands ?? [];
                const transitions = navigation.filter(
                    (n) => n.sequence > (run.navigationSequence ?? 0)
                );
                if (
                    transitions.length &&
                    transitions[0].sequence > (run.navigationSequence ?? 0) + 1 &&
                    run.navigationSequence
                )
                    transitions[0] = { ...transitions[0], reason: 'resync' };
                const { result: next, save } = await execute(session.vm, state ?? {}, {
                    transitions,
                    now: Date.now(),
                    type: starting ? 'start' : 'tick',
                    services,
                    generation: run.generation,
                    source: release.source,
                    commands: commands.map((value) => JSON.parse(value)),
                    wall: key,
                    feeds: samples ?? {},
                    slide
                });
                // Retain ownership across ticks. Other gateways can take over after expiry.
                const commit = async (tx?: ClientSession) => {
                    if (lost || !valid() || (service && !(await options.published!(release, tx))))
                        return false;
                    return (
                        (
                            await runs.updateOne(
                                {
                                    _id: id,
                                    attempt: run.attempt,
                                    owner,
                                    $expr: { $gt: ['$until', '$$NOW'] }
                                },
                                [
                                    {
                                        $set: {
                                            completedGeneration: '$generation',
                                            history: historySample(false),
                                            sequence: { $add: [{ $ifNull: ['$sequence', 0] }, 1] },
                                            state: { $literal: JSON.stringify(next ?? null) },
                                            ...(service
                                                ? {
                                                      source: release.source,
                                                      release: release._id,
                                                      contract
                                                  }
                                                : {}),
                                            navigationSequence:
                                                transitions.at(-1)?.sequence ??
                                                run.navigationSequence ??
                                                0,
                                            // Remove only the prefix read under this claim. Concurrent appends survive.
                                            commands: {
                                                $slice: [
                                                    { $ifNull: ['$commands', []] },
                                                    commands.length,
                                                    32
                                                ]
                                            },
                                            error: false,
                                            durationMs: { $subtract: ['$$NOW', '$claimed'] },
                                            updated: '$$NOW',
                                            until: { $add: ['$$NOW', leaseMs] },
                                            due: '$$NOW'
                                        }
                                    }
                                ],
                                tx ? { session: tx } : majority
                            )
                        ).matchedCount === 1
                    );
                };
                const saved = await save((tx) =>
                    service && !tx
                        ? storage!.client.withSession((s) =>
                              s.withTransaction(() => commit(s), majority)
                          )
                        : commit(tx)
                );
                if (!saved) stop(id);
                else
                    options.broadcast?.(
                        {
                            ...run,
                            state: JSON.stringify(next ?? null),
                            sequence: (run.sequence ?? 0) + 1,
                            updated: new Date(),
                            contract
                        },
                        release
                    );
            }
        } catch (error) {
            stop(id, false);
            if (lost || !valid()) return;
            if (error instanceof GuestRefused) {
                // Another step took the capacity between this step's check and its start, so
                // nothing ran: hand the run back on schedule, as the check would have.
                await yieldLease(runs, id, owner, run.attempt);
                return;
            }
            if (error instanceof StoreConflict) {
                // A conflicting store write did not complete the logical task.
                await checkpoint(
                    runs,
                    run,
                    state ?? null,
                    0,
                    false,
                    undefined,
                    undefined,
                    kind === 'task'
                );
                return;
            }
            await checkpoint(
                runs,
                run,
                run.state ? JSON.parse(run.state) : null,
                kind === 'task' ? 30000 : 2000,
                true,
                undefined,
                failure(error)
            );
        } finally {
            end();
            if (!valid() || lost) {
                stop(id);
                await yieldLease(runs, id, owner, run.attempt);
            }
        }
    }
    return {
        owns: (id: string) => live.has(id),
        async step(...args: Parameters<typeof executeStep>) {
            const id = runKey(args[1], args[2], args[3]);
            if (busy.has(id)) return;
            busy.add(id);
            try {
                await executeStep(...args);
            } finally {
                busy.delete(id);
                cancelled.delete(id);
            }
        },
        prune(ids: Set<string>) {
            for (const id of busy) if (!ids.has(id) && !id.includes(':task:')) cancelled.add(id);
            for (const id of live.keys()) if (!ids.has(id)) stop(id);
        },
        /** Settles once every lease release started so far has reached the database or failed. */
        async released() {
            while (releasing.size) await Promise.all(releasing);
        }
    };
}
