import type { SourceRequest } from './sourceRequest';

export type StudioMode = 'slides' | 'split' | 'source';

/**
 * Where an editing link goes. Inside the slide editor, `commit` and `slide` name the working copy
 * and slide on screen, so Slides and Split keep them. Elsewhere, `format` and `branch` choose the
 * working copy; the editor then opens on the slide last edited in that format.
 */
export type EditPlace = {
    branch?: string;
    format?: string;
    commit?: string;
    slide?: string;
};

/**
 * Link props for an editing mode. Slides and Split are the slide editor; Source is its own page.
 * `source` names what Split's or Source's code editor opens (see `sourceRequestOf`).
 */
export function editLink(
    projectId: string,
    mode: StudioMode,
    place: EditPlace = {},
    source?: SourceRequest | null
) {
    const branch = place.branch || undefined;
    const code: { file?: string; entry?: string; create?: 'element' } =
        mode === 'slides' || !source ? {} : source;
    if (mode === 'source')
        return {
            to: '/quarry/projects/$projectId/source',
            params: { projectId },
            search: { branch, ...code }
        } as const;
    const editorMode = mode === 'split' ? ('split' as const) : ('slides' as const);
    if (place.commit && place.slide)
        return {
            to: '/quarry/editor/$projectId/$commitId/$slideId',
            params: { projectId, commitId: place.commit, slideId: place.slide },
            search: { mode: editorMode, ...code }
        } as const;
    return {
        to: '/quarry/editor/$projectId',
        params: { projectId },
        search: { branch, format: place.format || undefined, mode: editorMode, ...code }
    } as const;
}

/**
 * What a project viewer's editor opens (decision 100): the format's shared draft, else its release. A
 * Viewer makes no working copy, so a format with neither has nothing to show.
 */
export function viewerCommit(
    project: {
        defaultStageId?: string | null;
        stages: Array<{
            id: string;
            archivedAt?: unknown;
            headCommitId?: string | null;
            publishedCommitId?: string | null;
        }>;
    },
    format: string | undefined
) {
    const stages = project.stages.filter((stage) => !stage.archivedAt);
    const stage =
        stages.find((s) => s.id === format) ??
        stages.find((s) => s.id === project.defaultStageId) ??
        stages[0];
    return stage?.headCommitId ?? stage?.publishedCommitId ?? null;
}
