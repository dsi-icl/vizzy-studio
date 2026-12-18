import { useShallow } from 'zustand/react/shallow';

import { useEditorStore } from '~/lib/editorStore';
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
