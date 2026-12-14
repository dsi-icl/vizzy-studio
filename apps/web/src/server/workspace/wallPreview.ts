import { stageLayoutsEqual } from '@repo/db/schema';

import { checkPrograms } from '~/lib/releaseChecks';
import { dbCol, collections } from '~/server/collections';

import { getCluster } from '../cluster/access';
import { buildRevision } from './build';
import { validatePinned } from './review';
import { settings } from './settings';
import { WorkspaceError, type Repository, type Head } from './store';

async function refresh(wall: string) {
    getCluster()?.relay({ kind: 'binding', wallId: wall });
    await (await import('../bus/bus.binding')).refreshBinding(wall);
}
async function restore(wallId: string, token: string) {
    const wall = await dbCol.walls.findByWallId(wallId);
    if (!wall?.programPreview || wall.programPreview.id !== token) return;
    const previous = wall.programPreview.previous;
    let valid = false;
    if (previous) {
        const project = await dbCol.projects.findById(previous.projectId);
        valid =
            !!project &&
            !project.deletedAt &&
            project.stages.some((s) => !s.archivedAt && s.publishedCommitId === previous.commitId);
    }
    if (await dbCol.walls.changeBinding(wallId, wall.bindingRevision ?? 0, valid ? previous : null))
        await refresh(wallId);
}
export async function expirePreviews() {
    const expired = await dbCol.walls.find({
        boundSource: 'live',
        $or: [
            { 'programPreview.until': { $lte: Date.now() } },
            { 'programPreview.id': { $exists: true }, allowLivePreview: { $ne: true } }
        ]
    });
    for (const wall of expired)
        if (wall.programPreview) await restore(wall.wallId, wall.programPreview.id);
}
export async function previewWall(
    repo: Repository,
    base: Head,
    input: {
        wall: string;
        revision: number;
        commit: string;
        artifact: string;
        slide: string;
        token?: string;
    }
) {
    const { wall: wallId, commit, slide, artifact } = input;
    const wall = await dbCol.walls.findByWallId(wallId);
    if (!wall) throw new WorkspaceError('Unknown wall');
    if (input.token) {
        if (wall.boundProjectId !== repo.id || wall.programPreview?.id !== input.token)
            throw new WorkspaceError('Preview has ended', 409);
        await restore(wallId, input.token);
        return { ended: true };
    }
    const project = await dbCol.projects.findById(repo.id);
    const target = await dbCol.commits.findById(commit);
    const stage = project?.stages.find((s) => s.id === target?.stageId);
    if (
        !stage ||
        project?.deletedAt ||
        stage.archivedAt ||
        !target ||
        target.projectId !== repo.id ||
        target.isMutableHead ||
        target.isAutoSave ||
        target.workspaceBranch !== repo.branch ||
        !target.content.slides.some((s) => s.id === slide)
    )
        throw new WorkspaceError('Select a saved slide');
    const assertAvailable = async () => {
        const { isWallTargetedBySignage } = await import('../bus/bus.binding');
        if (
            !wall.allowLivePreview ||
            wall.boundSource === 'live' ||
            wall.boundSource === 'signage' ||
            wall.programPreview ||
            (await isWallTargetedBySignage(wallId)) ||
            input.revision !== (wall.bindingRevision ?? 0) ||
            (wall.layoutTemplate && !stageLayoutsEqual(stage.layout, wall.layoutTemplate))
        )
            throw new WorkspaceError('Wall unavailable or layout changed', 409);
    };
    await assertAvailable();
    const pinned = await collections.workspace.releases.findOne({ _id: commit, project: repo.id });
    if (pinned) {
        if (pinned.artifact !== artifact) throw new WorkspaceError('Pinned release changed', 409);
        await validatePinned(repo.id, target.content, pinned);
    } else {
        const build = await buildRevision(repo, base, await settings(repo.id));
        if (build.hash !== artifact || base.version !== (await repo.head()).version)
            throw new WorkspaceError('Build changed. Review again.', 409);
        checkPrograms(target.content, build.programs);
    }
    await assertAvailable();
    const previous =
        wall.boundSource === 'gallery' &&
        wall.boundProjectId &&
        wall.boundCommitId &&
        wall.boundSlideId
            ? {
                  projectId: wall.boundProjectId,
                  commitId: wall.boundCommitId,
                  slideId: wall.boundSlideId,
                  source: 'gallery' as const
              }
            : null;
    const id = crypto.randomUUID(),
        until = Date.now() + 300000;
    if (
        !(await dbCol.walls.changeBinding(wallId, input.revision, {
            projectId: repo.id,
            commitId: commit,
            slideId: slide,
            source: 'live',
            launchId: id,
            programPreview: { artifact, id, until, previous }
        }))
    )
        throw new WorkspaceError('Wall binding changed', 409);
    await refresh(wallId);
    return { token: id, until };
}
