import { expect, test } from 'bun:test';

import { LayerWindow } from '../../src/lib/layerWindow';
import { acceptSnapshot, clearSnapshot, followSnapshot } from '../../src/lib/workspaceSnapshots';
const tile = { x: 0, y: 0, w: 1000, h: 600 };
const base = { cx: 1600, cy: 300, width: 100, height: 400, scaleX: 1, scaleY: 1, rotation: 0 };
test('a drag anticipates the destination, holds a hidden layer, then evicts', () => {
    const w = new LayerWindow();
    const seen: string[] = [];
    w.subscribe((s) => seen.push(s.phase));
    const visible = { ...base, cx: 950 };
    expect(w.sample(base, base, tile, false, 0)).toBe('detached');
    expect(w.sample(base, visible, tile, false, 16)).toBe('preloading');
    expect(w.sample(visible, visible, tile, true, 32)).toBe('active');
    w.sample(visible, visible, tile, true, 48);
    expect(w.sample(base, base, tile, false, 64)).toBe('suspended');
    expect(w.sample(base, base, tile, false, 2600)).toBe('detached');
    expect(seen).toEqual(['preloading', 'active', 'suspended']);
});
test('motion towards the screen warms before the margin, including mirrored rotation', () => {
    const w = new LayerWindow();
    w.sample(base, base, tile, false, 1);
    const closer = { ...base, cx: 1550 };
    expect(w.sample(closer, closer, tile, false, 17)).toBe('preloading');
    expect(w.needsFrame).toBe(true);
    expect(w.sample(closer, closer, tile, false, 33)).toBe('suspended');
    expect(w.needsFrame).toBe(true);
    expect(w.sample(closer, closer, tile, false, 2534)).toBe('detached');
    expect(w.needsFrame).toBe(false);
    const rotated = { ...base, rotation: 90, scaleY: -2 };
    expect(new LayerWindow().sample(rotated, rotated, tile, false, 1)).toBe('preloading');
});

test('suspended elements catch up from one latest projection without streaming hidden updates', () => {
    const w = new LayerWindow(),
        bus = {};
    const sequences: number[] = [];
    const port = {
        postMessage: ({ sequence }: { sequence: number }) => sequences.push(sequence)
    } as unknown as MessagePort;
    const stop = followSnapshot('A', 'P', 'C', port, false, w);
    function push(sequence: number) {
        acceptSnapshot(bus, {
            type: 'workspace_public',
            generation: 'g',
            sequence,
            updated: sequence,
            wall: 'A',
            project: 'P',
            commit: 'C',
            value: sequence
        });
    }
    try {
        w.sample(base, base, tile, true, 0);
        push(1);
        w.sample(base, base, tile, false, 50);
        push(2);
        push(3);
        expect(sequences).toEqual([1]);
        w.sample(base, base, tile, true, 80);
        expect(sequences).toEqual([1, 3]);
    } finally {
        stop();
        clearSnapshot(bus);
    }
});
