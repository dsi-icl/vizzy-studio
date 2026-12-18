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

/** Link props for an editing mode. Slides and Split are the slide editor; Source is its own page. */
export function editLink(projectId: string, mode: StudioMode, place: EditPlace = {}) {
    const branch = place.branch || undefined;
    if (mode === 'source')
        return {
            to: '/quarry/projects/$projectId/source',
            params: { projectId },
            search: { branch }
        } as const;
    const editorMode = mode === 'split' ? ('split' as const) : ('slides' as const);
    if (place.commit && place.slide)
        return {
            to: '/quarry/editor/$projectId/$commitId/$slideId',
            params: { projectId, commitId: place.commit, slideId: place.slide },
            search: { mode: editorMode }
        } as const;
    return {
        to: '/quarry/editor/$projectId',
        params: { projectId },
        search: { branch, format: place.format || undefined, mode: editorMode }
    } as const;
}
