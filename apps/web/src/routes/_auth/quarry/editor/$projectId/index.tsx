import { createFileRoute, redirect } from '@tanstack/react-router';

import { lastSlide } from '~/components/StudioShell';
import { $ensureMutableHead, $getCommit, $openBranchHead } from '~/server/projects.fns';

/**
 * Opens a format's working copy on a branch: main's, or the branch's own. Either is made on
 * first use; a branch with only code so far starts from main's slides. It opens on the slide last
 * edited in that format in this tab, or on the first slide.
 */
export const Route = createFileRoute('/_auth/quarry/editor/$projectId/')({
    beforeLoad: async ({ params, search, preload }) => {
        // Opening makes the working copy, so a hover's preload must not: only a visit opens it.
        if (preload) return;
        const { projectId } = params;
        const headCommitId = search.branch
            ? await $openBranchHead({
                  data: {
                      projectId,
                      stageId: search.format ?? (await $ensureMutableHeadStage(projectId)),
                      workspaceBranch: search.branch
                  }
              })
            : await $ensureMutableHead({ data: { projectId, stageId: search.format } });
        const commit = await $getCommit({ data: { id: headCommitId } });
        const slides = commit?.content?.slides ?? [];
        const last = commit ? lastSlide(projectId, commit.stageId) : null;
        const slideId = slides.find((s) => s.id === last)?.id ?? slides[0]?.id ?? 'default';

        throw redirect({
            to: '/quarry/editor/$projectId/$commitId/$slideId',
            params: { projectId, commitId: headCommitId, slideId },
            search: { mode: search.mode }
        });
    }
});

/** The format a branch is looked up in when none is given: the one main's head belongs to. */
async function $ensureMutableHeadStage(projectId: string) {
    const head = await $ensureMutableHead({ data: { projectId } });
    const commit = await $getCommit({ data: { id: head } });
    if (!commit) throw new Error('Project has no working copy');
    return commit.stageId;
}
