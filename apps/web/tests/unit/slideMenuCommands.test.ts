import { describe, expect, test } from 'bun:test';

import { computeDistributeUpdates } from '../../src/lib/editorDistribute';
import { computeStepUpdates } from '../../src/lib/editorLayerOrder';
import { choosePaste } from '../../src/lib/editorPaste';
import type { LayerWithEditorState } from '../../src/lib/types';

const box = (id: number, cx: number, width: number, extra: Record<string, unknown> = {}) =>
    ({
        numericId: id,
        type: 'shape',
        shape: 'rectangle',
        config: {
            cx,
            cy: cx,
            width,
            height: width,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            zIndex: id,
            visible: true,
            ...extra
        },
        fill: '#000000',
        strokeColor: '#ffffff',
        strokeDash: [],
        strokeWidth: 2,
        cornerRadius: 0
    }) as LayerWithEditorState;

const zOrder = (layers: LayerWithEditorState[], updates: LayerWithEditorState[]) => {
    const z = new Map(layers.map((l) => [l.numericId, l.config.zIndex]));
    for (const u of updates) z.set(u.numericId, u.config.zIndex);
    return [...z].sort((a, b) => a[1] - b[1]).map(([id]) => id);
};

describe('bring forward and send backward (decision 89)', () => {
    const stack = [box(1, 0, 10), box(2, 0, 10), box(3, 0, 10), box(4, 0, 10)];

    test('step one place, keeping the rest in order', () => {
        expect(zOrder(stack, computeStepUpdates(stack, [2], 'forward'))).toEqual([1, 3, 2, 4]);
        expect(zOrder(stack, computeStepUpdates(stack, [3], 'backward'))).toEqual([1, 3, 2, 4]);
    });

    test('a selection moves together past its neighbour', () => {
        expect(zOrder(stack, computeStepUpdates(stack, [1, 2], 'forward'))).toEqual([3, 1, 2, 4]);
        expect(zOrder(stack, computeStepUpdates(stack, [3, 4], 'backward'))).toEqual([1, 3, 4, 2]);
    });

    test('nothing changes at the end of the stack', () => {
        expect(computeStepUpdates(stack, [4], 'forward')).toEqual([]);
        expect(computeStepUpdates(stack, [1], 'backward')).toEqual([]);
        expect(computeStepUpdates(stack, [3, 4], 'forward')).toEqual([]);
    });
});

describe('distribute (decision 89)', () => {
    test('equal gaps between edges, outermost layers stay', () => {
        // Edges: 0–100, 120–140, 400–500 → span 500, sizes 220, gaps 140.
        const layers = [box(1, 50, 100), box(2, 130, 20), box(3, 450, 100)];
        const updates = computeDistributeUpdates(layers, 'horizontal');
        expect(updates.map((u) => [u.numericId, u.config.cx])).toEqual([[2, 250]]);
        expect(updates[0].config.cy).toBe(130);
    });

    test('vertical distribution moves cy only', () => {
        const layers = [box(1, 50, 100), box(2, 130, 20), box(3, 450, 100)];
        const [moved] = computeDistributeUpdates(layers, 'vertical');
        expect([moved.config.cx, moved.config.cy]).toEqual([130, 250]);
    });

    test('needs three layers; locked layers count but stay', () => {
        expect(computeDistributeUpdates([box(1, 50, 100), box(2, 450, 100)], 'horizontal')).toEqual(
            []
        );
        const layers = [box(1, 50, 100), box(2, 130, 20, { locked: true }), box(3, 450, 100)];
        expect(computeDistributeUpdates(layers, 'horizontal')).toEqual([]);
    });

    test('already even: nothing moves', () => {
        const layers = [box(1, 50, 100), box(2, 250, 100), box(3, 450, 100)];
        expect(computeDistributeUpdates(layers, 'horizontal')).toEqual([]);
    });
});

describe('what a paste puts on the slide (decision 89)', () => {
    const image = new File(['x'], 'a.png', { type: 'image/png' });
    const copied = { marker: 'Rectangle 1' };

    test('images upload first', () => {
        expect(choosePaste({ text: 'Rectangle 1', images: [image] }, copied)).toBe('images');
    });

    test('our own copy while the system clipboard still holds its marker', () => {
        expect(choosePaste({ text: 'Rectangle 1', images: [] }, copied)).toBe('layers');
        expect(choosePaste({ text: '', images: [] }, copied)).toBe('layers');
        // Unreadable clipboard, or a copy whose marker could not be written.
        expect(choosePaste(null, copied)).toBe('layers');
        expect(choosePaste({ text: 'Hello', images: [] }, { marker: null })).toBe('layers');
    });

    test('text copied since then becomes a text layer', () => {
        expect(choosePaste({ text: 'Hello', images: [] }, copied)).toBe('text');
        expect(choosePaste({ text: 'Hello', images: [] }, null)).toBe('text');
    });

    test('nothing to paste', () => {
        expect(choosePaste({ text: '   ', images: [] }, null)).toBeNull();
        expect(choosePaste(null, null)).toBeNull();
    });
});
