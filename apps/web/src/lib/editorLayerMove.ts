import { MIN_LAYER_DIMENSION } from './fitSizeToViewport';
import { getLineBounds } from './stageGeometry';
import { getLinePaths, type LayerWithEditorState } from './types';

type Point = { x: number; y: number };

/**
 * A drawn line is its points; its config only mirrors their bounds. Apply a stage transform to every
 * point (a move, or the Transformer's move, scale and rotation) and refresh the bounds.
 */
export function transformLinePoints(
    layer: Extract<LayerWithEditorState, { type: 'line' }>,
    transform: (point: Point) => Point
): Extract<LayerWithEditorState, { type: 'line' }> {
    const linePaths = getLinePaths(layer).map((path) => {
        const next: number[] = [];
        for (let i = 0; i + 1 < path.length; i += 2) {
            const p = transform({ x: path[i], y: path[i + 1] });
            next.push(Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100);
        }
        return next;
    });
    const bounds = getLineBounds(linePaths.flat());
    if (!bounds) return layer;
    const line = linePaths.reduce((longest, path) =>
        path.length > longest.length ? path : longest
    );
    return {
        ...layer,
        line,
        ...(layer.linePaths ? { linePaths } : {}),
        config: {
            ...layer.config,
            cx: Math.round(bounds.cx),
            cy: Math.round(bounds.cy),
            width: Math.max(MIN_LAYER_DIMENSION, Math.round(bounds.width)),
            height: Math.max(MIN_LAYER_DIMENSION, Math.round(bounds.height))
        }
    };
}

/** Moves any layer by a stage-unit delta: its centre, and a drawn line's points with it. */
export function translateLayer<T extends LayerWithEditorState>(
    layer: T,
    dx: number,
    dy: number
): T {
    if (layer.type === 'line')
        return transformLinePoints(layer, ({ x, y }) => ({ x: x + dx, y: y + dy })) as T;
    return {
        ...layer,
        config: {
            ...layer.config,
            cx: layer.config.cx + dx,
            cy: layer.config.cy + dy
        }
    };
}

/**
 * The other layers a drag of `leader` carries: every selected, unlocked layer besides it. The
 * leader must itself be selected; dragging an unselected layer moves only that layer.
 */
export function dragCompanions(
    selectedIds: readonly string[],
    layers: ReadonlyMap<number, LayerWithEditorState>,
    leader: number
): LayerWithEditorState[] {
    if (!selectedIds.includes(String(leader))) return [];
    const companions: LayerWithEditorState[] = [];
    for (const id of selectedIds) {
        const layer = layers.get(Number(id));
        if (!layer || layer.numericId === leader || layer.config.locked) continue;
        companions.push(layer);
    }
    return companions;
}
