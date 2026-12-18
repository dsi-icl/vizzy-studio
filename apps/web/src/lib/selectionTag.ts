import { layerName } from './layerNames';
import { assetForUrl } from './mediaReveal';
import { sourceEntryOf, sourceFileOf } from './sourceRequest';
import type { LayerWithEditorState } from './types';

/** What the selection's name tag says and does (decision 85). */
export type SelectionTagContent =
    | { kind: 'source'; label: string; entry: string }
    | { kind: 'media'; label: string; url: string; name?: string }
    | { kind: 'name'; label: string };

export function selectionTagOf(
    layer: LayerWithEditorState,
    files: { entries: readonly { kind: string; name: string; path: string }[] } | undefined,
    assets: readonly { url: string; name: string }[] | undefined
): SelectionTagContent {
    const entry = sourceEntryOf(layer);
    if (entry) {
        const path = files ? sourceFileOf(files.entries, entry) : null;
        return { kind: 'source', label: path?.split('/').pop() ?? layerName(layer), entry };
    }
    if (layer.type === 'image' || layer.type === 'video') {
        const asset = assets ? assetForUrl(assets, layer.url, layer.name) : undefined;
        return {
            kind: 'media',
            label: asset?.name ?? layerName(layer),
            url: layer.url,
            name: layer.name ?? undefined
        };
    }
    return { kind: 'name', label: layerName(layer) };
}
