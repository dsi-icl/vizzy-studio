import { objectStore } from '~/lib/assetStorage';
import { checkPrograms, type StageContent } from '~/lib/releaseChecks';
import { collections, dbCol } from '~/server/collections';

import { flushLocal, flushPeers } from '../yjs/canvasSave';
import { buildRevision } from './build';
import { readBundle, type Release } from './runs';
import { settings } from './settings';
import { repository, WorkspaceError, type Repository, type Head } from './store';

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
        : await buildRevision(repo, base, await settings(repo.id));
    try {
        checkPrograms(commit.content, build.programs);
    } catch (e) {
        throw new WorkspaceError((e as Error).message, 422);
    }
    return {
        version: base.version,
        commit: id,
        contentRevision: commit.contentRevision ?? 0,
        content: commit.content,
        pinned: !!release,
        mutable: !!commit.isMutableHead,
        source: release?.source ?? base.commit,
        artifact: release?.artifact ?? ('hash' in build ? build.hash : ''),
        programs: build.programs.map(({ kind, name, parameters }) => ({ kind, name, parameters })),
        schedules: build.schedules
    };
}
export async function freeze(repo: Repository, id: string, expected: number, actor: string) {
    const target = await load(repo, id);
    if (!target.isMutableHead) return { id };
    await flush(id);
    const head = await load(repo, id);
    if (!head.isMutableHead || expected !== (head.contentRevision ?? 0))
        throw new WorkspaceError('Slide edits arrived during review. Review the new version.', 409);
    return {
        id: await dbCol.commits.saveHeadSnapshot(id, expected, {
            projectId: repo.id,
            workspaceBranch: head.workspaceBranch,
            stageId: head.stageId,
            content: head.content,
            message: 'Program release',
            parentId: head.parentId ?? null,
            authorEmail: actor,
            isMutableHead: false,
            isAutoSave: false
        })
    };
}
