import type { LayerWithEditorState } from './types';

export const LAYER_PASTE_OFFSET = 20;

export function snapshotCopyableLayers(
    layers: Iterable<LayerWithEditorState>
): LayerWithEditorState[] {
    return Array.from(layers)
        .filter((layer) => !layer.isUploading)
        .sort((a, b) => a.config.zIndex - b.config.zIndex)
        .map((layer) => structuredClone(layer));
}

/** The nth paste of the same copy cascades down and right from the original. */
export function cascadeOffset(pasteNumber: number) {
    const step = LAYER_PASTE_OFFSET * Math.max(1, pasteNumber);
    return { dx: step, dy: step };
}

/** Moves copied layers so their bounding box centres on `at` (paste at the pointer, decision 89). */
export function offsetToPoint(
    layers: readonly LayerWithEditorState[],
    at: { x: number; y: number }
) {
    if (!layers.length) return { dx: 0, dy: 0 };
    const left = Math.min(
        ...layers.map((l) => l.config.cx - Math.abs(l.config.width * l.config.scaleX) / 2)
    );
    const right = Math.max(
        ...layers.map((l) => l.config.cx + Math.abs(l.config.width * l.config.scaleX) / 2)
    );
    const top = Math.min(
        ...layers.map((l) => l.config.cy - Math.abs(l.config.height * l.config.scaleY) / 2)
    );
    const bottom = Math.max(
        ...layers.map((l) => l.config.cy + Math.abs(l.config.height * l.config.scaleY) / 2)
    );
    return { dx: Math.round(at.x - (left + right) / 2), dy: Math.round(at.y - (top + bottom) / 2) };
}

export function createPastedLayers(
    copiedLayers: Iterable<LayerWithEditorState>,
    offset: { dx: number; dy: number },
    allocateId: () => number,
    allocateZIndex: () => number
): LayerWithEditorState[] {
    return Array.from(copiedLayers).map((source) => {
        const layer = structuredClone(source);
        const pasted: LayerWithEditorState = {
            ...layer,
            numericId: allocateId(),
            config: {
                ...layer.config,
                cx: layer.config.cx + offset.dx,
                cy: layer.config.cy + offset.dy,
                zIndex: allocateZIndex()
            }
        };

        delete pasted.progress;
        delete pasted.isUploading;

        if (pasted.type === 'line') {
            pasted.line = pasted.line.map(
                (coordinate, index) => coordinate + (index % 2 ? offset.dy : offset.dx)
            );
        } else if (pasted.type === 'text') {
            // Nothing to reset. textHtml/textState/textFormat are *content* and
            // must carry over, so the copy seeds from structured state instead
            // of re-deriving from HTML. Fields identifying the source's Yjs
            // document are a different matter and must not be carried — strip
            // those here, never the content.
        } else if (pasted.type === 'video') {
            pasted.playback = {
                status: 'paused',
                anchorMediaTime: 0,
                anchorServerTime: 0
            };
            pasted.rvfcActive = false;
        }

        return pasted;
    });
}
