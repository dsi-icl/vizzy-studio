import { randomUUID } from 'node:crypto';

import { objectStore } from '~/lib/assetStorage';

import { collections, dbCol } from '../collections';
import type { FeedSamples } from './feed';
import { isolate, runtimeSlots } from './isolate';
import { sessions } from './live';
import { valid, type PreviewSession } from './previewSession';
import { publishSnapshots } from './publicBus';
import type { Snapshot } from './routing';
import { leaseMs, readBundle } from './runs';
import { repository, WorkspaceError } from './store';
import { coordinate, studioSnapshot } from './studioBus';

const rows = collections.previewSessions;
const majority = { writeConcern: { w: 'majority' as const } };
type RecordValue = {
    scope: 'project' | 'wall';
    wall?: string;
    name: string;
    key: string;
    value: unknown;
    version: string;
};
type Checkpoint = {
    states: Record<string, unknown>;
    records: RecordValue[];
    slides: Record<string, string>;
};
type Guest = Awaited<ReturnType<typeof isolate>>;
type Output = {
    result: unknown;
    changes: (RecordValue & { expected: string | null; remove?: boolean })[];
};
function applyChanges(records: RecordValue[], wall: string, changes: Output['changes']) {
    for (const change of changes) {
        const { scope, name, key, expected, value } = change;
        const target = scope === 'wall' ? wall : undefined;
        const i = records.findIndex(
            (r) => r.scope === scope && r.wall === target && r.name === name && r.key === key
        );
        if ((records[i]?.version ?? null) !== expected) throw Error('Stale preview write');
        if (i >= 0) records.splice(i, 1);
        if (!change.remove)
            records.push({ scope, name, key, wall: target, value, version: randomUUID() });
        if (records.length > 256) throw Error('Preview storage full');
    }
}
type Target = {
    wall: string;
    commit: string;
    slide?: string;
    program?: { cue?: string; parameters?: unknown };
};
export function createPreviewRuntime(available: () => boolean) {
    const owner = randomUUID();
    const guests = new Map<string, { guest: Guest; code: string }>();
    const running = new Set<string>();
    const known = new Set<string>();
    const close = (prefix: string, except?: Set<string>) => {
        for (const [id, slot] of guests)
            if (id.startsWith(prefix) && !except?.has(id)) {
                slot.guest.close();
                guests.delete(id);
            }
    };
    void rows.createIndex({ expires: 1 }, { expireAfterSeconds: 0 }).catch(() => {});
    async function tick(
        source: string,
        targets: Target[],
        inputs: FeedSamples | undefined,
        views: Map<string, Snapshot>
    ) {
        if (!available() || running.has(source)) return;
        running.add(source);
        const prefix = source + '\0';
        try {
            const row = await rows.findOneAndUpdate(
                {
                    _id: source,
                    ...valid,
                    $or: [
                        { owner },
                        { owner: { $exists: false } },
                        { $expr: { $lte: ['$until', '$$NOW'] } }
                    ]
                },
                [
                    {
                        $set: {
                            epoch: {
                                $cond: [
                                    { $eq: ['$owner', owner] },
                                    { $ifNull: ['$epoch', 1] },
                                    { $add: [{ $ifNull: ['$epoch', 0] }, 1] }
                                ]
                            },
                            owner,
                            until: { $add: ['$$NOW', leaseMs] }
                        }
                    }
                ],
                { returnDocument: 'after', ...majority }
            );
            if (!row) {
                close(prefix);
                return;
            }
            const { project, requested, generation, epoch } = row;
            const hash = requested === row.rejected ? row.active : requested;
            if (!hash) return;
            const fence = {
                _id: source,
                owner,
                epoch,
                generation,
                requested,
                version: row.version,
                sequence: row.sequence,
                $expr: { $and: [{ $gt: ['$expires', '$$NOW'] }, { $gt: ['$until', '$$NOW'] }] }
            };
            const candidate = hash !== row.active;
            const next = new Set<string>();
            try {
                const repo = repository(
                    collections.workspace,
                    objectStore(),
                    project,
                    source.split(':')[1]
                );
                const bundle = await readBundle(repo, hash);
                const checkpoint: Checkpoint = JSON.parse(
                    row.checkpoint ?? '{"states":{},"records":[],"slides":{}}'
                );
                const services: Record<string, unknown> = Object.create(null);
                const feeds =
                    row.mode === 'sandbox'
                        ? (inputs ?? {})
                        : row.mode === 'replay'
                          ? JSON.parse(row.samples ?? '{}')
                          : {};
                const now = Date.now();
                const waitingFor: string[] = [];
                const commands = row.commands.map((s) => JSON.parse(s));
                const outputs: PreviewSession['outputs'] = [];
                async function execute(key: string, code: string, event: object, wall?: string) {
                    const id = prefix + generation + '/' + key;
                    if (guests.get(id)?.code !== code) {
                        guests.get(id)?.guest.close();
                        guests.delete(id);
                    }
                    next.add(id);
                    let slot = guests.get(id);
                    const fresh = !slot;
                    if (!slot) {
                        if (runtimeSlots().free < 2)
                            throw new WorkspaceError('Preview capacity unavailable', 503);
                        slot = {
                            code,
                            guest: await isolate(code, project + ':preview', 'backend')
                        };
                        guests.set(id, slot);
                    }
                    const args = [
                        checkpoint.states[key] ?? {},
                        {
                            ...event,
                            now,
                            type: fresh ? 'start' : 'tick',
                            source: hash,
                            generation: epoch ?? 1,
                            feeds
                        }
                    ];
                    if (wall)
                        args.push(checkpoint.records.filter((r) => !r.wall || r.wall === wall));
                    const out = await slot.guest.invoke(...args);
                    const state = wall ? (out as Output).result : out;
                    if (wall) applyChanges(checkpoint.records, wall, (out as Output).changes);
                    checkpoint.states[key] = state;
                    return (state as { public?: unknown } | null)?.public ?? null;
                }
                for (const p of bundle.programs.filter((p) => p.kind === 'service')) {
                    if (row.mode === 'live') {
                        const view = views.get(project + ':service:' + p.name);
                        if (view?.contract && view.contract === bundle.services?.[p.name]?.version)
                            services[p.name] = view.value;
                        else waitingFor.push(p.name);
                    } else services[p.name] = await execute('service:' + p.name, p.code, {});
                }
                const backend = bundle.programs.find((p) => p.kind === 'backend');
                if (backend)
                    for (const { wall, commit, slide, program } of targets) {
                        const key = 'wall:' + wall;
                        const previous = checkpoint.slides[key];
                        const transitions =
                            slide && slide !== previous
                                ? [
                                      {
                                          launchId: generation,
                                          sequence: row.sequence + 1,
                                          effectiveAt: now,
                                          reason: previous ? 'navigate' : 'mount',
                                          previous: previous
                                              ? { id: previous, parameters: {} }
                                              : null,
                                          current: {
                                              id: slide,
                                              cue: program?.cue,
                                              parameters: program?.parameters ?? {}
                                          }
                                      }
                                  ]
                                : [];
                        if (slide) checkpoint.slides[key] = slide;
                        const value = await execute(
                            key,
                            backend.code,
                            {
                                wall,
                                slide,
                                services,
                                transitions,
                                commands: commands
                                    .filter((c) => c.wall === wall)
                                    .map(({ entry, input }) => ({ entry, input }))
                            },
                            wall
                        );
                        outputs.push({ wall, commit, value: JSON.stringify(value) });
                    }
                const state = JSON.stringify(checkpoint);
                if (Buffer.byteLength(state) > 640000) throw Error('Preview checkpoint too large');
                if (!available() || !known.has(source)) {
                    close(prefix);
                    return;
                }
                const saved = await rows.updateOne(
                    fence,
                    [
                        {
                            $set: {
                                waitingFor: { $literal: waitingFor },
                                active: hash,
                                updated: '$$NOW',
                                checkpoint: { $literal: state },
                                outputs: { $literal: outputs },
                                sequence: row.sequence + 1,
                                commands: { $slice: ['$commands', row.commands.length, 32] },
                                ...(candidate || !row.rejected
                                    ? { error: '$$REMOVE', rejected: '$$REMOVE' }
                                    : {})
                            }
                        }
                    ],
                    majority
                );
                if (!saved.matchedCount) {
                    close(prefix);
                    return;
                }
                close(prefix, next);
                if (candidate) {
                    const draft = await collections.draftPreviews.findOne({ _id: source, hash });
                    if (draft)
                        await coordinate(source, {
                            type: 'built',
                            id: randomUUID(),
                            hash,
                            at: Date.now() + 4200,
                            version: draft.version
                        });
                }
            } catch (error) {
                close(prefix);
                const temporary = error instanceof WorkspaceError && error.status === 503;
                await rows.updateOne(
                    fence,
                    {
                        $set: {
                            error: temporary
                                ? 'Waiting for preview capacity'
                                : 'Preview failed. Check the server entry or reset state.',
                            ...(candidate && !temporary ? { rejected: hash } : {})
                        }
                    },
                    majority
                );
            }
        } finally {
            running.delete(source);
        }
    }
    let publishing = false;
    let nextPoll = 0;
    async function publish(observer = false) {
        if (publishing || (observer ? Date.now() < nextPoll : !known.size)) return;
        publishing = true;
        try {
            const list = await rows
                .find(observer ? valid : { _id: { $in: [...known] }, ...valid }, {
                    projection: {
                        outputs: 1,
                        generation: 1,
                        sequence: 1,
                        updated: 1,
                        project: 1,
                        active: 1
                    }
                })
                .toArray();
            if (observer) nextPoll = Date.now() + (list.length ? 0 : 2000);
            for (const row of list)
                for (const out of row.outputs ?? []) {
                    const data = {
                        value: JSON.parse(out.value),
                        sequence: row.sequence,
                        generation: row.generation,
                        updated: row.updated?.getTime() ?? 0
                    };
                    if (out.wall === '@studio') studioSnapshot(row._id, data);
                    else
                        await publishSnapshots(
                            collections.workspace.runs,
                            {
                                _id: out.commit + ':backend:' + out.wall,
                                project: row.project,
                                sequence: row.sequence,
                                updated: row.updated,
                                state: JSON.stringify({ public: data.value })
                            },
                            row.generation
                        );
                }
        } finally {
            publishing = false;
        }
    }
    return {
        async discover(
            active: Map<string, () => Promise<void>>,
            projects: Set<string>,
            inputs: Map<string, FeedSamples>,
            views: Map<string, Snapshot>
        ) {
            const list = await rows.find(valid, { projection: { project: 1, mode: 1 } }).toArray();
            const sources = new Set<string>();
            for (const s of list) {
                const project = await dbCol.projects.findById(s.project);
                if (!project || project.deletedAt) continue;
                const repo = repository(
                    collections.workspace,
                    objectStore(),
                    s.project,
                    s._id.split(':')[1]
                );
                const targets: Target[] = [{ wall: '@studio', commit: '' }];
                for (const slide of await sessions(repo))
                    for (const wall of slide.walls)
                        targets.push({
                            wall,
                            commit: slide.commit,
                            slide: slide.slide,
                            program: slide.program
                        });
                sources.add(s._id);
                if (s.mode === 'sandbox') projects.add(s.project);
                active.set('preview/' + s._id, () =>
                    tick(s._id, targets, inputs.get(s.project), views)
                );
            }
            for (const id of known) if (!sources.has(id)) close(id + '\0');
            known.clear();
            sources.forEach((id) => known.add(id));
        },
        clear() {
            known.clear();
            close('');
        },
        publish
    };
}
