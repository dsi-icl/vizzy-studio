import { expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';

import { asset } from '../../../../packages/sdk/index.js';
import { workspaceSettings } from '../../src/lib/workspace';

test('asset bindings require stable project IDs and distinct library paths', () => {
    const valid = (path: string, id = '0'.repeat(24)) =>
        workspaceSettings.safeParse({ sdk: 1, schedules: {}, library: { [path]: id } }).success;
    expect(valid('library/art/logo')).toBe(true);
    expect(valid('assets/logo')).toBe(false);
    expect(valid('library/../logo')).toBe(false);
    expect(valid('library/art/logo', 'logo.png')).toBe(false);
});

test('asset metadata is lazy and immutable, exact and preferred widths share URLs', async () => {
    const { port1, port2 } = new MessageChannel();
    const root = globalThis as typeof globalThis & { vizzyPort?: MessagePort };
    const old = root.vizzyPort;
    root.vizzyPort = port1;
    const requests: unknown[] = [];
    port2.onmessage = ({ data: { name, input, id } }) => {
        const git = input.path.startsWith('assets/');
        const video = input.path === 'library/video';
        const variants = [1600, 200, 800].map((width) => ({
            width,
            height: width / 2,
            size: 2,
            mimeType: 'image/webp'
        }));
        if (name === '#assetInfo') {
            port2.postMessage({
                id,
                result: {
                    version: 'v1',
                    name: 'data.json',
                    size: 2,
                    source: git ? 'git' : 'library',
                    mimeType: video ? 'video/mp4' : 'image/png',
                    tiles: git || video ? undefined : { tileSize: 256, maxZoom: 3, format: 'webp' },
                    width: 2048,
                    height: 1024,
                    variants: git || video ? [] : variants,
                    ...(video ? { poster: { variants, mimeType: 'image/jpeg', size: 2 } } : {})
                }
            });
        } else {
            if (name === '#assetTile') requests.push(input);
            else requests.push([input.path, input.version, input.variant]);
            port2.postMessage({ id, result: { data: btoa('{}'), more: false } });
        }
    };
    try {
        const image = await asset('library/logo');
        expect(image.aspectRatio).toBe(2);
        expect(image.variants.map((v) => v.width)).toEqual([200, 800, 1600]);
        expect(Object.isFrozen(image.variants[1])).toBe(true);
        expect(requests).toEqual([]);
        const [preferred, exact] = await Promise.all([
            image.url({ width: 701 }),
            image.variants[1].url()
        ]);
        expect(exact).toBe(preferred);
        expect(requests).toEqual([['library/logo', 'v1', 800]]);
        expect(await image.url({ width: 4000 })).toBe(await image.variants[2].url());
        expect(await image.url({ original: true })).not.toBe(exact);
        await rejects(image.url({ width: 0 }), /positive/);
        image.revoke();
        const tiles = image.tiles!;
        expect(tiles.grid(2)).toEqual({ columns: 4, rows: 2 });
        expect(() => tiles.grid(4)).toThrow();
        expect(await tiles.get(2, 0, 2).catch((error) => error)).toBeInstanceOf(RangeError);
        expect((await tiles.get(2, 3, 1, { prefetch: true })).type).toBe('image/webp');
        expect(requests.pop()).toEqual({
            path: 'library/logo',
            version: 'v1',
            z: 2,
            x: 3,
            y: 1,
            prefetch: true
        });
        const file = await asset('assets/data.json');
        expect(file.mimeType).toBe('application/json');
        expect(file.variants).toEqual([]);
        expect(await file.json<Record<string, unknown>>()).toEqual({});
        expect(await file.url({ width: 42 })).toBe(await file.url({ original: true }));
        file.revoke();
        const video = await asset('library/video');
        expect(video.variants).toEqual([]);
        expect(video.poster?.variants.length).toBe(3);
        await video.poster?.url({ width: 64 });
        expect(requests.at(-1)).toEqual(['library/video', 'v1', 200]);
        video.revoke();
    } finally {
        port1.close();
        port2.close();
        root.vizzyPort = old;
    }
});

test('pinned byte ranges share blocks, preserve boundaries and retry short reads', async () => {
    const { port1, port2 } = new MessageChannel();
    const root = globalThis as typeof globalThis & { vizzyPort?: MessagePort };
    const old = root.vizzyPort;
    root.vizzyPort = port1;
    const reads: number[] = [];
    let truncated = true;
    port2.onmessage = ({ data: { name, input, id } }) => {
        if (name === '#assetInfo') {
            port2.postMessage({
                id,
                result: { source: 'library', size: 10, partSize: 4, version: 'pinned' }
            });
            return;
        }
        if (input.version !== 'pinned') return port2.postMessage({ id, error: 'stale' });
        reads.push(input.index);
        const data = ['abcd', 'efgh', truncated ? 'i' : 'ij'][input.index];
        port2.postMessage({ id, result: { data: btoa(data), more: input.index < 2 } });
    };
    try {
        const file = await asset('library/data');
        await rejects(file.range(-1, 1), RangeError);
        await rejects(file.range(0, 11), RangeError);
        expect((await file.range(10, 10)).byteLength).toBe(0);
        const [a, b] = await Promise.all([file.range(4, 8), file.range(5, 7)]);
        new Uint8Array(a).fill(0);
        expect(new TextDecoder().decode(b)).toBe('fg');
        expect(reads).toEqual([1]);
        await rejects(file.range(7, 10), /Invalid asset block/);
        truncated = false;
        expect(new TextDecoder().decode(await file.range(3, 10))).toBe('defghij');
        expect(reads).toEqual([1, 2, 0, 2]);
    } finally {
        root.vizzyPort = old;
        port1.close();
        port2.close();
    }
});
