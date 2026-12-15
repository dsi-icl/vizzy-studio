import { objectStore } from '~/lib/assetStorage';
import { checkPrograms, type StageContent } from '~/lib/releaseChecks';
import { collections, dbCol } from '~/server/collections';

import { flushLocal, flushPeers } from '../yjs/canvasSave';
import { buildRevision } from './build';
import { compareRevision, describePrograms } from './comparison';
import { readBundle, type Release } from './runs';
import { settings } from './settings';
import { digest, repository, WorkspaceError, type Repository, type Head } from './store';

export async function validatePinned(id: string, content: StageContent, release: Release) {
    const bundle = await readBundle(
        repository(collections.workspace, objectStore(), id),
        release.artifact
    );
    const metadata = bundle as typeof bundle & { commit?: string; configVersion?: number };
    if (metadata.commit !== release.source || metadata.configVersion !== release.configVersion)
        throw new WorkspaceError('The pinned build does not match the saved source.', 409);
    checkPrograms(content, bundle.programs);
    return bundle;
}
async function load(repo: Repository, id: string) {
    const commit = await dbCol.commits.findById(id);
    if (
        !commit ||
        commit.projectId !== repo.id ||
        commit.workspaceBranch !== repo.branch ||
        (!commit.isMutableHead && commit.isAutoSave)
    )
        throw new WorkspaceError('Select a valid presentation revision');
    return commit;
}
async function flush(id: string) {
    if (!(await flushPeers(id)) || !(await flushLocal(id)))
        throw new WorkspaceError('Unable to confirm edits on every gateway. Retry.', 409);
}
export async function review(repo: Repository, base: Head, id: string) {
    let commit = await load(repo, id);
    if (commit.isMutableHead) {
        await flush(id);
        commit = await load(repo, id);
    }
    const release = await collections.workspace.releases.findOne({
        _id: id,
        project: repo.id,
        stage: commit.stageId
    });
    if (!release && !base.commit)
        throw new WorkspaceError(
            'Commit the workspace source in Code before reviewing a release.',
            409
        );
    const build = release
        ? await validatePinned(repo.id, commit.content, release)
        : await buildRevision(repo, base, await settings(repo));
    try {
        checkPrograms(commit.content, build.programs);
    } catch (e) {
        throw new WorkspaceError((e as Error).message, 422);
    }
    const artifact = release?.artifact ?? ('hash' in build ? build.hash : '');
    const bundle = await readBundle(repo, artifact);
    const candidate = { content: commit.content, bundle };
    const project = await dbCol.projects.findById(repo.id);
    const published =
        project?.stages.find((stage) => stage.id === commit.stageId)?.publishedCommitId ?? null;
    const primary = project?.defaultStageId === commit.stageId;
    const walls = await dbCol.walls.find({
        boundProjectId: repo.id,
        boundSource: { $in: ['gallery', 'signage'] },
        boundCommitId: { $ne: null }
    });
    const names = Object.keys(bundle.services ?? {});
    const runs = await collections.workspace.runs
        .find(
            { project: repo.id, _id: { $in: names.map((name) => repo.id + ':service:' + name) } },
            { projection: { _id: 1, paused: 1, contract: 1 } }
        )
        .toArray();
    const runFor = (name: string) => runs.find((r) => r._id === repo.id + ':service:' + name);
    const paused = names.filter((name) => runFor(name)?.paused);
    const incompatible = names.filter(
        (name) =>
            runFor(name)?.contract !== undefined &&
            runFor(name)?.contract !== bundle.services?.[name].version
    );
    let stopped: string[] = [];
    let comparison;
    if (published) {
        const current = await dbCol.commits.findById(published);
        if (!current || current.projectId !== repo.id || current.stageId !== commit.stageId)
            throw new WorkspaceError('Published revision changed. Refresh the stage.', 409);
        const pin = await collections.workspace.releases.findOne({
            _id: published,
            project: repo.id,
            stage: commit.stageId
        });
        stopped = Object.keys(pin?.services ?? {}).filter((name) => !names.includes(name));
        const prior = pin ? await readBundle(repo, pin.artifact) : undefined;
        comparison = {
            artifact: pin?.artifact ?? null,
            source: pin?.source ?? null,
            changes: compareRevision({ content: current.content, bundle: prior }, candidate)
        };
    }
    return {
        published,
        impact: { primary, walls: walls.length, paused, incompatible, stopped },
        comparison,
        version: base.version,
        commit: id,
        contentRevision: commit.contentRevision ?? 0,
        content: commit.content,
        pinned: !!release,
        mutable: !!commit.isMutableHead,
        source: release?.source ?? base.commit,
        artifact,
        media: Object.entries(bundle.media ?? {}).map(([path, { name, id, version }]) => ({
            path,
            name,
            id,
            version
        })),
        programs: describePrograms(candidate),
        schedules: build.schedules,
        services: bundle.services,
        boundTasks: bundle.boundTasks
    };
}
export async function freeze(
    repo: Repository,
    id: string,
    expected: number,
    actor: string,
    requestId?: string
) {
    const target = await load(repo, id);
    if (!target.isMutableHead) return { id };
    // Give retries of this exact freeze the same Mongo identity, including across gateways.
    const snapshotId = requestId
        ? digest(JSON.stringify([repo.id, repo.branch, id, expected, actor, requestId])).slice(
              0,
              24
          )
        : undefined;
    async function replay() {
        if (!snapshotId) return;
        const prior = await dbCol.commits.findById(snapshotId);
        if (
            prior &&
            prior.projectId === repo.id &&
            prior.stageId === target.stageId &&
            !prior.isMutableHead &&
            prior.workspaceBranch === repo.branch &&
            prior.authorEmail === actor
        )
            return { id: snapshotId };
    }
    const saved = await replay();
    if (saved) return saved;
    try {
        await flush(id);
        const head = await load(repo, id);
        if (!head.isMutableHead || expected !== (head.contentRevision ?? 0))
            throw new WorkspaceError(
                'Slide edits arrived during review. Review the new version.',
                409
            );
        return {
            id: await dbCol.commits.saveHeadSnapshot(
                id,
                expected,
                {
                    projectId: repo.id,
                    workspaceBranch: head.workspaceBranch,
                    stageId: head.stageId,
                    content: head.content,
                    message: 'Program release',
                    parentId: head.parentId ?? null,
                    authorEmail: actor,
                    isMutableHead: false,
                    isAutoSave: false
                },
                undefined,
                snapshotId
            )
        };
    } catch (error) {
        const previous = await replay();
        if (previous) return previous;
        throw error;
    }
}
