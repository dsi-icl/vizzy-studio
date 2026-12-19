import { create } from 'zustand';

import type { LayerWithEditorState } from './types';

/**
 * The layers each slide had when it was last open in this editor, by `commit/slide`, so its
 * thumbnail keeps the latest edits after another slide opens. Slides not opened yet show their
 * saved copy.
 */
export const useSlideStills = create<{
    bySlide: Record<string, readonly LayerWithEditorState[]>;
    keep: (key: string, layers: readonly LayerWithEditorState[]) => void;
}>()((set) => ({
    bySlide: {},
    keep: (key, layers) => set((s) => ({ bySlide: { ...s.bySlide, [key]: layers } }))
}));
