import { create } from 'zustand';

/**
 * Dialogs an editor action asks for (decision 89): the registry runs outside React, so it names
 * the layer here and `EditorRequests` opens the dialog.
 */
export const useEditorRequests = create<{
    rename: number | null;
    replace: number | null;
    /** A slide whose row should start renaming in place. */
    renameSlide: string | null;
}>()(() => ({ rename: null, replace: null, renameSlide: null }));
