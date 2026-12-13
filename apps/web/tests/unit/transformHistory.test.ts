import { test, expect } from 'bun:test';

import type { Layer } from '../../src/lib/types';
import {
    forgetTransforms,
    recordTransform,
    replayTransform
} from '../../src/server/bus/transformHistory';

function scene() {
    const a = {},
        b = {};
    const layer: Layer = {
        type: 'shape',
        shape: 'rectangle',
        numericId: 7,
        fill: '#fff',
        strokeColor: '#000',
        strokeWidth: 1,
        strokeDash: [],
        cornerRadius: 0,
        config: {
            cx: 0,
            cy: 0,
            width: 80,
            height: 20,
            scaleX: 1,
            scaleY: 1,
            zIndex: 1,
            rotation: 0,
            visible: true
        }
    };
    const layers = new Map<number, Layer>([[7, layer]]);
    function move(editor: object, patch: Partial<Layer['config']>) {
        const current = layers.get(7)!;
        const next = { ...current, config: { ...current.config, ...patch } };
        recordTransform(editor, layers, next);
        layers.set(7, next);
    }
    return { a, b, layers, move };
}

test('undo and redo retain unrelated edits and are scoped to the editor', () => {
    const { a, b, move, layers } = scene();
    move(a, { cx: 80, rotation: 5 });
    move(b, { cy: 25, visible: false });
    expect(replayTransform({}, layers, 'undo')).toBe('empty');
    replayTransform(a, layers, 'undo');
    expect(layers.get(7)?.config).toMatchObject({ cx: 0, rotation: 0, cy: 25, visible: false });
    replayTransform(a, layers, 'redo');
    expect(layers.get(7)?.config).toMatchObject({ cx: 80, rotation: 5, cy: 25, visible: false });
    replayTransform(b, layers, 'undo');
    expect(layers.get(7)?.config).toMatchObject({ cx: 80, cy: 0, visible: false });
});

test('a conflicting resize cannot be partially undone or replayed', () => {
    const { a, b, move, layers } = scene();
    move(a, { width: 100, height: 40 });
    move(b, { height: 50 });
    expect(replayTransform(a, layers, 'undo')).toBe('conflict');
    expect(layers.get(7)?.config).toMatchObject({ width: 100, height: 50 });
    replayTransform(b, layers, 'undo');
    move(a, { height: 45 });
    expect(replayTransform(b, layers, 'redo')).toBe('conflict');
});

test('a lock, numeric ID reuse and scope replacement invalidate old transforms', () => {
    for (const mode of ['lock', 'delete', 'replace']) {
        const { a, move, layers } = scene();
        move(a, { cx: 90 });
        if (mode === 'lock') move(a, { locked: true });
        else forgetTransforms(layers, mode === 'delete' ? 7 : undefined);
        expect(replayTransform(a, layers, 'undo')).toBe('conflict');
        expect(layers.get(7)?.config.cx).toBe(90);
    }
});

test('history is bounded and a new transform discards redo', () => {
    const { a, move, layers } = scene();
    for (let i = 1; i <= 101; i++) move(a, { cx: i });
    for (let i = 0; i < 100; i++) replayTransform(a, layers, 'undo');
    expect(layers.get(7)?.config.cx).toBe(1);
    expect(replayTransform(a, layers, 'undo')).toBe('empty');
    move(a, { cy: 5 });
    expect(replayTransform(a, layers, 'redo')).toBe('empty');
});
