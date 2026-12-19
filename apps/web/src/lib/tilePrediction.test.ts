import { expect, test } from 'bun:test';

import type { ImageTileView } from './imageTiles';
import { createTileCache } from './tileCache';
import { predictTileEdge } from './tilePrediction';

const grid = Array.from({ length: 9 }, (_, i) => ({
    x: 1 + (i % 3),
    y: 1 + Math.floor(i / 3),
    z: 0
}));
const image = { width: 2560, height: 2560, tiles: { tileSize: 512 } };
const view: ImageTileView = {
    matrix: [1, 0, 0, 1, 0, 0],
    viewport: { x: 512, y: 512, width: 1536, height: 1536 },
    pixelRatio: 1
};

test('motion predicts only the two nearest cells beyond the leading edge', () => {
    const next: ImageTileView = { ...view, matrix: [1, 0, 0, 1, -10, 0] };
    const edge = predictTileEdge(view, next, grid, image);
    expect(edge.length).toBe(2);
    expect(edge[0]).toEqual({ x: 4, y: 2, z: 0 });
    expect(predictTileEdge(next, view, grid, image)[0]).toEqual({ x: 0, y: 2, z: 0 });
    expect(predictTileEdge(view, next, grid, { ...image, width: 2048 })).toEqual([]);
});

test('a stationary rotation or mirror maps the direction back to source coordinates', () => {
    const rotated: ImageTileView = { ...view, matrix: [0, 1, -1, 0, 2560, 0] };
    expect(
        predictTileEdge(rotated, { ...view, matrix: [0, 1, -1, 0, 2550, 0] }, grid, image)[0]
    ).toEqual({ x: 2, y: 0, z: 0 });
    const mirror: ImageTileView = { ...view, matrix: [-1, 0, 0, 1, 2560, 0] };
    expect(
        predictTileEdge(mirror, { ...view, matrix: [-1, 0, 0, 1, 2550, 0] }, grid, image)[0]
    ).toEqual({ x: 0, y: 2, z: 0 });
});

test('skip jitter, jumps, zoom, device ratio changes and active rotation', () => {
    for (const matrix of [
        [1, 0, 0, 1, 1, 0],
        [1, 0, 0, 1, -600, 0],
        [2, 0, 0, 2, 15, 0],
        [0, 1, -1, 0, 15, 0]
    ] as const)
        expect(predictTileEdge(view, { ...view, matrix }, grid, image)).toEqual([]);
    expect(predictTileEdge(view, { ...view, pixelRatio: 2 }, grid, image)).toEqual([]);
});

test('speculation leaves a slot for demand and a promoted tile shares the same read', async () => {
    const read = createTileCache({ concurrency: 3 });
    let release!: () => void;
    const barrier = new Promise<void>((r) => (release = r));
    const delayed = async () => {
        await barrier;
        return new Uint8Array([7]);
    };
    const first = read('a', delayed, 'prefetch');
    const second = read('b', delayed, 'prefetch');
    expect(read('a', delayed)).toBe(first);
    expect(await read('c', delayed, 'prefetch').catch((e: Error) => e.message)).toBe(
        'Prefetch busy'
    );
    expect((await read('c', async () => new Uint8Array([9])))[0]).toBe(9);
    release();
    await Promise.all([first, second]);
    expect(read.peek('a')?.[0]).toBe(7);
});
