import { create } from 'zustand';

import type { LayerWithEditorState } from './types';

/**
 * What Split's code editor should show next: the source of a live element (`kind/name`, as the
 * workspace discovers entries) or a new element file started in `elements/`. One request at a time;
 * each has a fresh id so asking again for the file already chosen still opens it.
 */
export type SourceRequest = { id: number } & ({ entry: string } | { create: 'element' });

type SourceRequestState = {
    request: SourceRequest | null;
    ask: (request: { entry: string } | { create: 'element' }) => void;
};

let next = 1;
export const useSourceRequest = create<SourceRequestState>()((set) => ({
    request: null,
    ask: (request) => set({ request: { ...request, id: next++ } })
}));

/** The workspace entry a layer runs (`vizzy:element/Welcome` → `element/Welcome`), if any. */
export function sourceEntryOf(layer: LayerWithEditorState | undefined): string | null {
    if (layer?.type !== 'web' || !layer.url.startsWith('vizzy:')) return null;
    const entry = layer.url.slice('vizzy:'.length);
    return /^[a-z]+\/[^/]+$/.test(entry) ? entry : null;
}

/** The file that holds an entry, or null when the workspace has no such entry. */
export function sourceFileOf(
    entries: readonly { kind: string; name: string; path: string }[],
    entry: string
): string | null {
    return entries.find((e) => e.kind + '/' + e.name === entry)?.path ?? null;
}
