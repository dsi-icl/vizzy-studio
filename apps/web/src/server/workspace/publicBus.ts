import type { Collection } from 'mongodb';

import {
    controllersByWallId,
    editorsByScope,
    galleriesByWallId,
    wallsByWallId,
    wallBindings,
    wallBindingSources,
    scopedState,
    wallRevisions,
    previewWalls,
    wallNavigation,
    type PeerEntry
} from '~/lib/busState.state';

import type { Run } from './runs';

const delivered = new WeakMap<PeerEntry, { id: string; sequence: number }>();
const sent = new WeakMap<PeerEntry, string>();

// One majority read per gateway reconciliation, independent of screen count.
// Recheck the binding after the read, including peers which joined during it.
export async function publishSnapshots(
    runs: Collection<Run>,
    direct?: Pick<Run, '_id' | 'state' | 'project' | 'sequence' | 'updated'>,
    previewGeneration?: string
) {
    const targets = new Map<
        string,
        { wall: string; commit: string; project: string; revision: number | undefined }
    >();
    for (const [wall, id] of wallBindings) {
        const source = wallBindingSources.get(wall);
        if (
            (previewGeneration
                ? source !== 'live'
                : source !== 'gallery' && source !== 'signage') ||
            previewWalls.has(wall) ||
            (!wallsByWallId.get(wall)?.size &&
                !controllersByWallId.get(wall)?.size &&
                !(
                    previewGeneration &&
                    (galleriesByWallId.get(wall)?.size || editorsByScope.get(id)?.size)
                ))
        )
            continue;
        const scope = scopedState.get(id);
        if (scope)
            targets.set(scope.commitId + ':backend:' + wall, {
                wall,
                commit: scope.commitId,
                project: scope.projectId,
                revision: wallRevisions.get(wall)
            });
    }
    if (!targets.size) return;
    const snapshots = direct
        ? [direct]
        : await runs
              .find(
                  { _id: { $in: [...targets.keys()] }, $expr: { $gt: ['$until', '$$NOW'] } },
                  {
                      projection: { project: 1, state: 1, sequence: 1, updated: 1 },
                      readConcern: { level: 'majority' }
                  }
              )
              .toArray();
    for (const run of snapshots) {
        const target = targets.get(run._id);
        if (!target || run.project !== target.project || !run.state) continue;
        const { wall, commit, project, revision } = target;
        const scope = scopedState.get(wallBindings.get(wall) ?? -1);
        if (
            scope?.commitId !== commit ||
            scope.projectId !== project ||
            previewWalls.has(wall) ||
            wallRevisions.get(wall) !== revision
        )
            continue;
        const value = JSON.parse(run.state)?.public ?? null;
        const generation = previewGeneration ?? wallNavigation.get(wall)?.launchId ?? commit;
        const signature = JSON.stringify([wall, commit, generation, value]);
        const payload = JSON.stringify({
            type: 'workspace_public',
            wall,
            commit,
            project,
            generation,
            sequence: run.sequence ?? 0,
            updated: run.updated?.getTime() ?? 0,
            value
        });
        for (const peers of [
            wallsByWallId.get(wall),
            controllersByWallId.get(wall),
            previewGeneration ? galleriesByWallId.get(wall) : undefined,
            previewGeneration ? editorsByScope.get(wallBindings.get(wall)!) : undefined
        ]) {
            if (!peers) continue;
            for (const entry of peers) {
                const auth = entry.meta.authContext;
                const grant = auth?.portal;
                if (
                    !grant &&
                    !(entry.meta.specimen === 'editor' && auth?.user) &&
                    auth?.user?.role !== 'admin' &&
                    !(auth?.device?.wallId === wall && auth.device.kind === entry.meta.specimen)
                )
                    continue;
                if (
                    grant &&
                    (grant.wallId !== wall ||
                        grant.revision !== revision ||
                        !grant.expiresAt ||
                        grant.expiresAt <= Date.now())
                )
                    continue;
                const cursor = delivered.get(entry);
                const id = JSON.stringify([wall, commit, generation]);
                if (cursor?.id === id && cursor.sequence > (run.sequence ?? 0)) continue;
                if (sent.get(entry) === signature) {
                    delivered.set(entry, { id, sequence: run.sequence ?? 0 });
                    continue;
                }
                try {
                    entry.peer.send(payload);
                    sent.set(entry, signature);
                    delivered.set(entry, { id, sequence: run.sequence ?? 0 });
                } catch {
                    sent.delete(entry);
                }
            }
        }
    }
}

// Change events are wake-ups only. The reconciliation pass also covers missed
// notifications, new peers, and deployments where the stream is unavailable.
export function snapshotPublisher(runs: Collection<Run>, ready: () => boolean) {
    let dirty = false,
        running = false,
        closed = false;
    const flush = async () => {
        if (!ready() || closed) return;
        dirty = true;
        if (running) return;
        running = true;
        try {
            while (dirty && ready() && !closed) {
                dirty = false;
                await publishSnapshots(runs);
            }
        } catch {
            console.warn('[Workspace] Snapshot delivery delayed');
        } finally {
            running = false;
        }
    };
    const stream = runs.watch([
        {
            $match: {
                operationType: 'update',
                'updateDescription.updatedFields.sequence': { $exists: true }
            }
        },
        { $project: { _id: 1 } }
    ]);
    stream.on('change', () => void flush());
    stream.on('error', () => console.warn('[Workspace] Using reconciliation for snapshots'));
    return {
        flush,
        stop: () => {
            closed = true;
            return stream.close();
        }
    };
}
