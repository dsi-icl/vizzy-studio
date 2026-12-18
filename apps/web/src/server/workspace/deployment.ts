import { randomUUID } from 'node:crypto';

import type { ClientSession, Collection } from 'mongodb';

import { clusterWallPresence } from '~/server/cluster/presence';
import { collections, dbCol } from '~/server/collections';

import { diagnostics } from './diagnostics';
import { programEngineState } from './isolate';
import type { Run } from './runs';
import { conflict } from './store';

export async function deployment(id: string, canControl: boolean) {
    const { runs, releases, journal } = collections.workspace;
    const [project, bindings, media] = await Promise.all([
        dbCol.projects.findById(id),
        dbCol.walls.find({
            boundProjectId: id,
            boundSource: { $in: ['gallery', 'signage'] },
            boundCommitId: { $ne: null }
        }),
        dbCol.assets.mediaIndexStatus(id)
    ]);
    if (!project || project.deletedAt) throw conflict();
    const stages = project.stages
        .filter((s) => !s.archivedAt)
        .map((s) => ({
            id: s.id,
            name: s.name,
            commit: s.publishedCommitId ?? null,
            primary: s.id === project.defaultStageId
        }));
    // Screens and controllers on every gateway of the cluster, not only this one (decision 95).
    const walls = bindings.map((w) => {
        const presence = clusterWallPresence(w.wallId);
        return {
            id: w.wallId,
            name: w.name,
            commit: w.boundCommitId!,
            source: w.boundSource,
            screens: presence.screens.length,
            controllers: presence.controllers,
            // False while a gateway has not reported: the counts may be low.
            complete: presence.complete
        };
    });
    const ids = [
        ...new Set(
            [...stages.map((s) => s.commit), ...walls.map((w) => w.commit)].filter(
                (v): v is string => !!v
            )
        )
    ];
    const pins = await releases
        .find({ project: id, _id: { $in: ids } }, { projection: { pack: 0 } })
        .toArray();
    const seals = await dbCol.commits.releaseSeals(id, ids);
    const revisions = ids.map((commit) => {
        const seal = seals.get(commit);
        const pin = pins.find((p) => p._id === commit);
        const problem =
            seal === undefined
                ? 'Presentation revision unavailable'
                : !pin && seal
                  ? 'Missing code release'
                  : pin && seal && seal !== pin.artifact
                    ? 'Build differs from sealed revision'
                    : null;
        return { commit, problem };
    });
    const primary = stages.find((s) => s.primary);
    const release = pins.find((p) => p._id === primary?.commit && p.stage === primary.id);
    const configured = Object.entries(release?.services ?? {});
    const report = await diagnostics(runs, id, journal, [
        ...configured.map(([name]) => id + ':service:' + name),
        ...walls.map((w) => w.commit + ':backend:' + w.id)
    ]);
    const services = configured.map(([name, config]) => {
        const run = report.current.find((r) => r.id === id + ':service:' + name);
        const status = run?.paused
            ? 'Paused'
            : config.mode === 'demand' && !walls.length
              ? 'Waiting for wall'
              : run?.error
                ? 'Retrying'
                : !run?.active
                  ? run?.updated
                      ? 'Lease expired'
                      : 'Waiting for worker'
                  : run.release !== release?._id || !run.ready
                    ? 'Starting'
                    : 'Running';
        return { name, ...config, status, run };
    });
    return {
        ...report,
        media,
        services,
        stages,
        walls,
        canControl,
        revisions,
        /** Container starts for this project's server code on the answering gateway. */
        engine: programEngineState(id) ?? null,
        pins: pins.map((p) => ({
            commit: p._id,
            source: p.source,
            settings: p.configVersion,
            artifact: p.artifact,
            backend: p.backend
        }))
    };
}

export type ServiceControl = {
    name: string;
    release: string;
    version: string | null;
    requestId: string;
    action: 'pause' | 'resume' | 'restart';
};
// The publication fence and audit entry share this transaction. Changing the
// attempt invalidates renewals and checkpoint writes from the previous worker.
export async function serviceControl(
    runs: Collection<Run>,
    project: string,
    input: ServiceControl,
    session: ClientSession
) {
    const _id = project + ':service:' + input.name;
    const control = [input.requestId, input.release, input.action, input.version].join(':');
    const row = await runs.findOne(
        { _id, project },
        { session, projection: { control: 1, controlVersion: 1, paused: 1 } }
    );
    if (row?.control === control) return false;
    if (
        (row?.controlVersion ?? null) !== input.version ||
        !!row?.paused !== (input.action === 'resume')
    )
        throw conflict();
    const result = await runs.updateOne(
        { _id, project },
        {
            $set: {
                control,
                controlVersion: randomUUID(),
                paused: input.action === 'pause',
                attempt: randomUUID(),
                owner: '',
                until: new Date(0),
                due: new Date(0),
                error: false
            },
            $unset: { workerNode: '' }
        },
        { session, upsert: !row }
    );
    if (!result.matchedCount && !result.upsertedCount) throw conflict();
    return true;
}
