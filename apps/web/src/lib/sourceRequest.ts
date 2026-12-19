import type { LayerWithEditorState } from './types';
import { z } from './zod';

const ENTRY = /^[a-z]+\/[^/]+$/;

/**
 * What the code editor should show, named in the address so every way in (inspector, name tag,
 * tool row, mode switch, a link from elsewhere) works the same, on a fresh load and in an open
 * editor: a file by path, a live element's source (`kind/name`, as the workspace discovers
 * entries) or a new element file started in `elements/`. The editor drops it from the address
 * once it has acted, so asking again for the same file opens it again.
 */
export const sourceSearch = {
    file: z.string().max(512).optional().catch(undefined),
    entry: z.string().max(256).regex(ENTRY).optional().catch(undefined),
    create: z.enum(['element']).optional().catch(undefined)
};

export type SourceRequest = { file: string } | { entry: string } | { create: 'element' };

/** The request an address carries, if any. */
export function sourceRequestOf(search: {
    file?: unknown;
    entry?: unknown;
    create?: unknown;
}): SourceRequest | null {
    if (search.create === 'element') return { create: 'element' };
    if (typeof search.entry === 'string' && ENTRY.test(search.entry))
        return { entry: search.entry };
    if (typeof search.file === 'string' && search.file) return { file: search.file };
    return null;
}

/** A stable key for a request, to act on each one once. */
export function sourceRequestKey(request: SourceRequest | null) {
    if (!request) return '';
    if ('create' in request) return 'create:' + request.create;
    if ('entry' in request) return 'entry:' + request.entry;
    return 'file:' + request.file;
}

/** The workspace entry a layer runs (`vizzy:element/Welcome` → `element/Welcome`), if any. */
export function sourceEntryOf(layer: LayerWithEditorState | undefined): string | null {
    if (layer?.type !== 'web' || !layer.url.startsWith('vizzy:')) return null;
    const entry = layer.url.slice('vizzy:'.length);
    return ENTRY.test(entry) ? entry : null;
}

/** The file that holds an entry, or null when the workspace has no such entry. */
export function sourceFileOf(
    entries: readonly { kind: string; name: string; path: string }[],
    entry: string
): string | null {
    return entries.find((e) => e.kind + '/' + e.name === entry)?.path ?? null;
}
