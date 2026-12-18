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
    movementStep: number
): LayerWithEditorState {
    const config = { ...layer.config };
    const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
    const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;

    if (shiftKey) {
        if (horizontal) {
            const width = Math.max(1, config.width + sign * movementStep);
            config.cx += (width - config.width) / 2;
            config.width = width;
        } else {
            const height = Math.max(1, config.height + sign * movementStep);
            config.cy += (height - config.height) / 2;
            config.height = height;
        }
    } else if (horizontal) {
        config.cx += sign * movementStep;
    } else {
        config.cy += sign * movementStep;
    }

    return { ...layer, config };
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
