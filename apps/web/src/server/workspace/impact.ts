import { collections, dbCol } from '~/server/collections';

import type { Release } from './runs';
import { WorkspaceError } from './store';

type Candidate = Pick<Release, 'services' | 'tasks' | 'boundTasks' | 'source' | 'configVersion'>;
export async function publicationImpact(
    project: string,
    stageId: string,
    action: 'publish' | 'unpublish' | 'default',
    candidate?: Candidate
) {
    const row = await dbCol.projects.findById(project);
    const stage = row?.stages.find((s) => s.id === stageId && !s.archivedAt);
    if (!row || !stage || row.deletedAt) throw new WorkspaceError('Stage unavailable', 404);
    const authority = row.stages.find((s) => s.id === row.defaultStageId && !s.archivedAt);
    const primary = stageId === row.defaultStageId || action === 'default';
    const prior = action === 'default' ? authority : stage;
    const lookup = async (s: typeof authority) =>
        s?.publishedCommitId
            ? collections.workspace.releases.findOne({
                  _id: s.publishedCommitId,
                  stage: s.id,
                  project
              })
            : null;
    const [before, target, walls] = await Promise.all([
        lookup(prior),
        action === 'default' ? lookup(stage) : null,
        dbCol.walls.find({
            boundProjectId: project,
            boundSource: { $in: ['gallery', 'signage'] },
            boundCommitId: { $ne: null }
        })
    ]);
    const next = action === 'default' ? target : candidate;
    const old = primary ? Object.keys(before?.services ?? {}) : [];
    const names = primary ? Object.keys(next?.services ?? {}) : [];
    const runs = await collections.workspace.runs
        .find(
            { project, _id: { $in: names.map((name) => project + ':service:' + name) } },
            { projection: { _id: 1, paused: 1, contract: 1 } }
        )
        .toArray();
    const runFor = (name: string) => runs.find((r) => r._id === project + ':service:' + name);
    const tasks = (pin?: Candidate | null) =>
        action === 'default'
            ? []
            : (pin?.tasks ?? []).map((t) => t + (pin?.boundTasks?.includes(t) ? ' (bound)' : ''));
    return {
        primary,
        walls: walls.length,
        wallNames: walls.map((w) => w.name || w.wallId),
        published: stage.publishedCommitId ?? null,
        defaultId: row.defaultStageId,
        defaultCommit: authority?.publishedCommitId ?? null,
        before: before?.source ?? null,
        after: next?.source ?? null,
        settingsBefore: before?.configVersion,
        settingsAfter: next?.configVersion,
        started: names.filter((n) => !old.includes(n)),
        stopped: old.filter((n) => !names.includes(n)),
        retained: names.filter((n) => old.includes(n)),
        paused: names.filter((n) => runFor(n)?.paused),
        incompatible: names.filter(
            (n) =>
                runFor(n)?.contract !== undefined &&
                runFor(n)?.contract !== next?.services?.[n].version
        ),
        tasksBefore: tasks(before),
        tasksAfter: tasks(next)
    };
}
