import { transformLinePoints, translateLayer } from './editorLayerMove';
import type { GSMessage, LayerWithEditorState } from './types';

export type EditorArrowKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

export interface KeyboardMoveBroadcaster {
    broadcastBinaryMove: (
        numericId: number,
        x: number,
        y: number,
        width: number,
        height: number,
        scaleX: number,
        scaleY: number,
        rotation: number
    ) => unknown;
    sendJSON: (message: GSMessage) => unknown;
}

export function isEditorArrowKey(key: string): key is EditorArrowKey {
    return key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown';
}

/**
 * Arrow keys move the selection by `movementStep`; Shift+arrow resizes it by the same step,
 * keeping its top-left corner in place (decision 75): Right and Down grow, Left and Up shrink.
 */
export function applyKeyboardArrowTransform(
    layer: LayerWithEditorState,
    key: EditorArrowKey,
    shiftKey: boolean,
    /** Step per axis: the snap grid's steps with Snap on (decision 87), else a fixed nudge. */
    steps: { x: number; y: number }
): LayerWithEditorState {
    const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
    const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
    const movementStep = horizontal ? steps.x : steps.y;

    if (!shiftKey)
        return horizontal
            ? translateLayer(layer, sign * movementStep, 0)
            : translateLayer(layer, 0, sign * movementStep);

    const { config } = layer;
    const width = horizontal ? Math.max(1, config.width + sign * movementStep) : config.width;
    const height = horizontal ? config.height : Math.max(1, config.height + sign * movementStep);
    if (layer.type === 'line') {
        // A drawn line is its points: stretch them from the top-left corner of their bounds.
        const left = config.cx - config.width / 2;
        const top = config.cy - config.height / 2;
        const sx = width / config.width;
        const sy = height / config.height;
        return transformLinePoints(layer, ({ x, y }) => ({
            x: left + (x - left) * sx,
            y: top + (y - top) * sy
        }));
    }
    return {
        ...layer,
        config: {
            ...config,
            cx: config.cx + (width - config.width) / 2,
            cy: config.cy + (height - config.height) / 2,
            width,
            height
        }
    };
}

export function broadcastKeyboardLayerTransform(
    broadcaster: KeyboardMoveBroadcaster,
    layer: LayerWithEditorState,
    gesture?: string
): void {
    const { config } = layer;
    broadcaster.broadcastBinaryMove(
        layer.numericId,
        config.cx,
        config.cy,
        config.width,
        config.height,
        config.scaleX,
        config.scaleY,
        config.rotation
    );
    broadcaster.sendJSON({
        type: 'upsert_layer',
        origin: 'editor:keyboard_arrow',
        ...(gesture ? { gesture } : {}),
        layer
    });
}
