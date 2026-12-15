import { randomUUID } from 'node:crypto';

import type { ClientSession, Collection } from 'mongodb';

import { failure } from './budget';
import type { Bundle } from './build';
import type { FeedSamples } from './feed';
import { hasRuntimeCapacity, isolate } from './isolate';
import { openStorage, StoreConflict, type StorageDB } from './persistence';
import type { Repository } from './store';
import { observe, type Journal } from './trace';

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
    boundTasks?: string[];
    tasks: string[];
    backend: boolean;
};
export type Run = {
    _id: string;
    operation?: string;
    status?: 'running' | 'pending' | 'retry' | 'complete' | 'cancelled' | 'ready';
    progress?: number;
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
                                        until: { $add: ['$$NOW', 15000] },
                                        claimed: '$$NOW',
                                        continued,
                                        ...(project ? { project: { $literal: project } } : {}),
                                        ...(id.includes(':backend:') || id.startsWith('input:')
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
export function scheduler(
    runs: Collection<Run>,
    owner: string,
    storage?: StorageDB,
    journal?: Collection<Journal>,
    eligible?: (release: Release, task: string, session?: ClientSession) => Promise<boolean>
) {
    const live = new Map<string, { vm: Awaited<ReturnType<typeof isolate>>; attempt: string }>();
    function stop(id: string) {
        live.get(id)?.vm.close();
        live.delete(id);
    }
    async function step(
        repo: Repository,
        release: Release,
        kind: 'task' | 'backend',
        key: string,
        slide?: string,
        samples?: FeedSamples,
        navigation: import('~/lib/slideNavigation').SlideEvent[] = []
    ) {
        const id = release._id + ':' + kind + ':' + key;
        if (
            !live.has(id) &&
            !hasRuntimeCapacity(repo.id, kind === 'backend' ? 'backend' : 'request')
        )
            return;
        const run = await claim(runs, id, owner, live.get(id)?.attempt, repo.id);
        if (!run) {
            stop(id);
            return;
        }
        if (!run.continued) stop(id);
        const state = run.state ? JSON.parse(run.state) : undefined;
        try {
            const bundle = await readBundle(repo, release.artifact);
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
                    if (live.size >= 12) throw Error('Local runtime capacity reached');
                    session = {
                        vm: await isolate(program.code, repo.id, 'backend', listener),
                        attempt: run.attempt
                    };
                    live.set(id, session);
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
                    type: session.attempt === run.attempt ? 'start' : 'tick',
                    commands: commands.map((value) => JSON.parse(value)),
                    wall: key,
                    feeds: samples ?? {},
                    slide
                });
                // Retain ownership across ticks. Other gateways can take over after expiry.
                const saved = await save(
                    async (tx) =>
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
                                            sequence: { $add: [{ $ifNull: ['$sequence', 0] }, 1] },
                                            state: { $literal: JSON.stringify(next ?? null) },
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
                                            until: { $add: ['$$NOW', 10000] },
                                            due: '$$NOW'
                                        }
                                    }
                                ],
                                tx ? { session: tx } : majority
                            )
                        ).matchedCount === 1
                );
                if (!saved) stop(id);
                else session.attempt = run.attempt;
            }
        } catch (error) {
            stop(id);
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
            await checkpoint(runs, run, state ?? null, 30000, true, undefined, failure(error));
        }
    }
    return {
        step,
        prune(ids: Set<string>) {
            for (const id of live.keys()) if (!ids.has(id)) stop(id);
        }
    };
}
