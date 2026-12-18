import { MIN_LAYER_DIMENSION } from './fitSizeToViewport';
import type { LayerWithEditorState } from './types';

/**
 * Spaces three or more layers evenly between the outermost two along one axis, by their edges,
 * so the gaps between them are equal (decision 89). Locked layers stay where they are but still
 * count. Returns only the layers that moved.
 */
export function computeDistributeUpdates(
    layers: readonly LayerWithEditorState[],
    axis: 'horizontal' | 'vertical'
): LayerWithEditorState[] {
    if (layers.length < 3) return [];
    const horizontal = axis === 'horizontal';
    const boxes = layers
        .map((layer) => {
            const size = Math.max(
                MIN_LAYER_DIMENSION,
                Math.abs(
                    horizontal
                        ? layer.config.width * layer.config.scaleX
                        : layer.config.height * layer.config.scaleY
                )
            );
            const centre = horizontal ? layer.config.cx : layer.config.cy;
            return { layer, size, start: centre - size / 2 };
        })
        .sort((a, b) => a.start - b.start);
    const first = boxes[0];
    const last = boxes[boxes.length - 1];
    const span = last.start + last.size - first.start;
    const gap = (span - boxes.reduce((sum, box) => sum + box.size, 0)) / (boxes.length - 1);
    const updates: LayerWithEditorState[] = [];
    let start = first.start;
    for (const box of boxes) {
        const centre = Math.round(start + box.size / 2);
        start += box.size + gap;
        if (box.layer.config.locked) continue;
        const current = horizontal ? box.layer.config.cx : box.layer.config.cy;
        if (centre === current) continue;
        updates.push({
            ...box.layer,
            config: { ...box.layer.config, [horizontal ? 'cx' : 'cy']: centre }
        });
    }
    return updates;
}
