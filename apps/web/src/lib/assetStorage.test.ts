import { describe, expect, test } from 'bun:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assetKey, assetReader, createObjectStore, parseByteRange } from './assetStorage';
import { createTileCache } from './tileCache';

describe('media storage', () => {
    test('validates configuration and confines object paths', () => {
        expect(createObjectStore({})).toBeNull();
        expect(() => createObjectStore({ VIZZY_S3_BUCKET: 'assets' })).toThrow();
        for (const name of ['', '..', '../file', 'nested/file', 'C:\\file', 'a\\b'])
            expect(() => assetKey(name)).toThrow();
    });
    test('single HTTP ranges include their last byte', () => {
        expect(parseByteRange('bytes=1-2', 8)).toEqual({ start: 1, end: 2 });
        expect(parseByteRange('bytes=-3', 8)).toEqual({ start: 5, end: 7 });
        expect(parseByteRange('bytes=4-', 8)).toEqual({ start: 4, end: 7 });
        expect(parseByteRange('bytes=4-20', 8)).toEqual({ start: 4, end: 7 });
        for (const value of [
            'bytes=8-',
            'bytes=2-1',
            'bytes=-',
            'bytes=-0',
            'bytes=0-1,3-5',
            'bytes=a-',
            'wat=1-2'
        ])
            expect(parseByteRange(value, 8)).toBeNull();
    });
    test('local mode still streams ranges and distinguishes a missing file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'vizzy-asset-'));
        try {
            await writeFile(join(dir, 'asset.mp4'), 'abcdefgh');
            const files = assetReader(dir, null);
            expect(await files.size('asset.mp4')).toBe(8);
            expect(await files.size('missing')).toBeNull();
            expect(
                await new Response(await files.stream('asset.mp4', { start: 1, end: 3 })).text()
            ).toBe('bcd');
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
    test('bounded reads share concurrent work, release failed entries and evict by byte budget', async () => {
        const cache = createTileCache({ capacity: 257, concurrency: 1, queueLimit: 1 });
        let n = 0;
        const load = async () => {
            n++;
            return new Uint8Array([1]);
        };
        const first = cache('a', load);
        expect(cache('a', load)).toBe(first);
        const second = cache('b', load);
        expect(await cache('c', load).catch((e: Error) => e.message)).toBe('Tile queue full');
        await Promise.all([first, second]);
        await cache('b', load);
        expect(n).toBe(2);
        await cache('a', load);
        expect(n).toBe(3);
        expect(
            await cache('c', async () => {
                throw Error('failed');
            }).catch((e: Error) => e.message)
        ).toBe('failed');
        await cache('c', load);
        expect(n).toBe(4);
    });
});
