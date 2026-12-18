import { describe, expect, test } from 'bun:test';

import {
    computeBringToFrontUpdates,
    computeSendToBackUpdates
} from '../../src/lib/editorLayerOrder';
import type { LayerWithEditorState } from '../../src/lib/types';

function shape(numericId: number, zIndex: number): LayerWithEditorState {
    return {
        numericId,
        type: 'shape',
        shape: 'rectangle',
        config: {
            cx: 100,
            cy: 100,
            width: 200,
            height: 200,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            zIndex,
            visible: true
        },
        fill: 'transparent',
        strokeColor: '#ffffff',
        strokeDash: [],
        strokeWidth: 2,
        cornerRadius: 0
    };
}

function zIndexById(updates: LayerWithEditorState[]) {
    return Object.fromEntries(updates.map((l) => [l.numericId, l.config.zIndex]));
}

describe('send to back ordering', () => {
    test('drops below every other layer', () => {
        const updates = computeSendToBackUpdates([shape(2, 1), shape(3, 2), shape(4, 3)], [4]);

        expect(zIndexById(updates)).toEqual({ 4: 0 });
    });

    test('does nothing when the layer is already at the back', () => {
        expect(computeSendToBackUpdates([shape(2, 1), shape(3, 2)], [2])).toHaveLength(0);
    });

    test('does nothing when the layer is alone on the slide', () => {
        expect(computeSendToBackUpdates([shape(2, 1)], [2])).toHaveLength(0);
    });

    test('breaks a tie for the lowest z-index', () => {
        const updates = computeSendToBackUpdates([shape(2, 1), shape(3, 1), shape(4, 2)], [3]);

        expect(zIndexById(updates)).toEqual({ 3: 0 });
    });

    test('moves a whole selection and keeps its internal order', () => {
        const updates = computeSendToBackUpdates(
            [shape(2, 1), shape(3, 2), shape(4, 3), shape(5, 4)],
            [5, 3]
        );

        expect(zIndexById(updates)).toEqual({ 3: -1, 5: 0 });
    });

    test('does nothing when the whole selection is already at the back', () => {
        expect(
            computeSendToBackUpdates([shape(2, 1), shape(3, 2), shape(4, 3)], [2, 3])
        ).toHaveLength(0);
    });
});

describe('bring to front ordering', () => {
    test('lifts the selection above everything, keeping its internal order', () => {
        const updates = computeBringToFrontUpdates(
            [shape(2, 1), shape(3, 2), shape(4, 3)],
            [4, 2],
            20
        );

        expect(zIndexById(updates)).toEqual({ 2: 20, 4: 21 });
    });

    test('does nothing when the layer is already on top', () => {
        expect(computeBringToFrontUpdates([shape(2, 1), shape(3, 2)], [3], 20)).toHaveLength(0);
    });

    test('still fires when the selection shares the top z-index', () => {
        const updates = computeBringToFrontUpdates([shape(2, 2), shape(3, 2)], [2, 3], 20);

        expect(zIndexById(updates)).toEqual({ 2: 20, 3: 21 });
    });
});
