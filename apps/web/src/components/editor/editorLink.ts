import { useShallow } from 'zustand/react/shallow';

import { useEditorStore } from '~/lib/editorStore';
import type { SourceRequest } from '~/lib/sourceRequest';
import { editLink, type StudioMode } from '~/lib/studioLinks';

function useEditorPlace() {
    return useEditorStore(
        useShallow((s) => ({
            branch: s.workspaceBranch,
            format: s.stageId ?? undefined,
            commit: s.commitId ?? undefined,
            slide: s.activeSlideId ?? undefined
        }))
    );
}

/** Link props from inside the slide editor to another mode, on the working copy and slide shown. */
export function useEditorLink(projectId: string, mode: StudioMode) {
    return editLink(projectId, mode, useEditorPlace());
}

/** Link props that open Split on a source: a live element's file, or a new element. */
export function useSourceLink(projectId: string, request: SourceRequest | null) {
    const place = useEditorPlace();
    return editLink(projectId, 'split', place, request);
}
