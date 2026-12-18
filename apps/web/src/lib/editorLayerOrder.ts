import type { LayerWithEditorState } from './types';

const byZIndex = (a: LayerWithEditorState, b: LayerWithEditorState) =>
    a.config.zIndex - b.config.zIndex;

/** Hand out consecutive z-indices from `floorZIndex` up, keeping only what moved. */
function restack(stack: LayerWithEditorState[], floorZIndex: number) {
    const updates: LayerWithEditorState[] = [];
    stack.forEach((layer, index) => {
        const zIndex = floorZIndex + index;
        if (layer.config.zIndex === zIndex) return;
        updates.push({ ...layer, config: { ...layer.config, zIndex } });
    });
    return updates;
}

function splitSelection(layers: Iterable<LayerWithEditorState>, numericIds: number[]) {
    const allLayers = Array.from(layers);
    const moving = new Set(numericIds);
    return {
        selected: allLayers.filter((l) => moving.has(l.numericId)).sort(byZIndex),
        others: allLayers.filter((l) => !moving.has(l.numericId)).sort(byZIndex)
    };
}

/**
 * Moves the selection under every other layer, keeping its own order. The slide's background is
 * not a layer (decision 88), so nothing sets a floor. Returns only the layers whose zIndex
 * changed: empty when the selection is already at the back.
 */
export function computeSendToBackUpdates(
    layers: Iterable<LayerWithEditorState>,
    numericIds: number[]
): LayerWithEditorState[] {
    const { selected, others } = splitSelection(layers, numericIds);
    if (!selected.length || !others.length) return [];
    const isAtBack = selected.every((s) => others.every((o) => s.config.zIndex < o.config.zIndex));
    if (isAtBack) return [];
    return restack(selected, others[0].config.zIndex - selected.length);
}

/**
 * Nothing caps the top of the stack, so the selection simply takes the next free
 * z-indices — `topZIndex` is expected to sit above every layer in play. Relative
 * order within the selection is preserved.
 */
export function computeBringToFrontUpdates(
    layers: Iterable<LayerWithEditorState>,
    numericIds: number[],
    topZIndex: number
): LayerWithEditorState[] {
    const { selected, others } = splitSelection(layers, numericIds);
    if (!selected.length) return [];

    const isAtFront = selected.every((s) => others.every((o) => s.config.zIndex > o.config.zIndex));
    const isOrdered = selected.every(
        (l, index) => index === 0 || l.config.zIndex > selected[index - 1].config.zIndex
    );
    if (isAtFront && isOrdered) return [];

    return restack(selected, topZIndex);
}

/**
 * Moves each selected layer one step past its nearest unselected neighbour, forward (up) or
 * backward (down), keeping the selection's own order (decision 89). The stack is renumbered
 * from its lowest z-index; only the layers whose zIndex changed are returned.
 */
export function computeStepUpdates(
    layers: Iterable<LayerWithEditorState>,
    numericIds: number[],
    direction: 'forward' | 'backward'
): LayerWithEditorState[] {
    const stack = Array.from(layers).sort(byZIndex);
    const moving = new Set(numericIds);
    if (!stack.some((l) => moving.has(l.numericId))) return [];
    const order = [...stack];
    if (direction === 'forward') {
        for (let i = order.length - 2; i >= 0; i--)
            if (moving.has(order[i].numericId) && !moving.has(order[i + 1].numericId))
                [order[i], order[i + 1]] = [order[i + 1], order[i]];
    } else {
        for (let i = 1; i < order.length; i++)
            if (moving.has(order[i].numericId) && !moving.has(order[i - 1].numericId))
                [order[i], order[i - 1]] = [order[i - 1], order[i]];
    }
    if (order.every((l, i) => l === stack[i])) return [];
    return restack(order, stack[0].config.zIndex);
}
