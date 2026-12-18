import { describe, expect, test } from 'bun:test';

import {
    applyKeyboardArrowTransform,
    broadcastKeyboardLayerTransform,
    isEditorArrowKey,
    type KeyboardMoveBroadcaster
} from './editorKeyboardMovement';
import type { GSMessage, LayerWithEditorState } from './types';

const layer: LayerWithEditorState = {
    numericId: 42,
    type: 'shape',
    shape: 'rectangle',
    fill: '#fff',
    strokeColor: '#000',
    strokeDash: [],
    strokeWidth: 1,
    cornerRadius: 0,
    config: {
        cx: 100,
        cy: 200,
        width: 300,
        height: 150,
        rotation: 5,
        scaleX: 1.25,
        scaleY: 0.75,
        zIndex: 4,
        visible: true
    }
};

describe('keyboard layer movement', () => {
    test('recognizes only arrow keys', () => {
        expect(isEditorArrowKey('ArrowLeft')).toBe(true);
        expect(isEditorArrowKey('ArrowDown')).toBe(true);
        expect(isEditorArrowKey('Escape')).toBe(false);
    });

    test('moves without mutating the source layer', () => {
        const moved = applyKeyboardArrowTransform(layer, 'ArrowRight', false, { x: 120, y: 120 });

        expect(moved.config.cx).toBe(220);
        expect(moved.config.cy).toBe(200);
        expect(layer.config.cx).toBe(100);
    });

    test('Shift+arrow resizes and keeps the top-left corner in place', () => {
        const wider = applyKeyboardArrowTransform(layer, 'ArrowRight', true, { x: 10, y: 10 });
        const shorter = applyKeyboardArrowTransform(layer, 'ArrowUp', true, { x: 10, y: 10 });

        expect(wider.config.width).toBe(310);
        expect(wider.config.cx - wider.config.width / 2).toBe(-50);
        expect(wider.config.rotation).toBe(5);
        expect(shorter.config.height).toBe(140);
        expect(shorter.config.cy - shorter.config.height / 2).toBe(125);
        expect(layer.config.width).toBe(300);
    });

    test('Shift+arrow never shrinks below one pixel', () => {
        const tiny = applyKeyboardArrowTransform(layer, 'ArrowLeft', true, { x: 1000, y: 1000 });
        expect(tiny.config.width).toBe(1);
    });

    test('broadcasts the same authoritative transform over binary and JSON', () => {
        const binaryCalls: unknown[][] = [];
        const jsonCalls: GSMessage[] = [];
        const broadcaster: KeyboardMoveBroadcaster = {
            broadcastBinaryMove: (...args) => binaryCalls.push(args),
            sendJSON: (message) => jsonCalls.push(message)
        };
        const moved = applyKeyboardArrowTransform(layer, 'ArrowUp', false, { x: 10, y: 10 });

        broadcastKeyboardLayerTransform(broadcaster, moved);

        expect(binaryCalls).toEqual([[42, 100, 190, 300, 150, 1.25, 0.75, 5]]);
        expect(jsonCalls).toEqual([
            {
                type: 'upsert_layer',
                origin: 'editor:keyboard_arrow',
                layer: moved
            }
        ]);
    });
});
