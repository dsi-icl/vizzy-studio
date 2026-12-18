import { useShallow } from 'zustand/react/shallow';

import { useEditorStore } from '~/lib/editorStore';
import { useSourceRequest } from '~/lib/sourceRequest';
import { editLink, type StudioMode } from '~/lib/studioLinks';

/** Link props from inside the slide editor to another mode, on the working copy and slide shown. */
export function useEditorLink(projectId: string, mode: StudioMode) {
    const place = useEditorStore(
        useShallow((s) => ({
            branch: s.workspaceBranch,
            format: s.stageId ?? undefined,
            commit: s.commitId ?? undefined,
            slide: s.activeSlideId ?? undefined
        }))
    );
    return editLink(projectId, mode, place);
}

/**
 * Link props that open Split on a source: the selected live element's file, or a new element. The
 * request goes to Split's code editor before the link changes mode, so an open Split follows it too.
 */
export function useSourceLink(
    projectId: string,
    request: { entry: string } | { create: 'element' } | null
) {
    const split = useEditorLink(projectId, 'split');
    const ask = useSourceRequest((s) => s.ask);
    return {
        ...split,
        onClick: () => {
            if (request) ask(request);
        }
    };
}
