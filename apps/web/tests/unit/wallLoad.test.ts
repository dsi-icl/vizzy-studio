import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';

import { createTileCache } from '../../src/lib/tileCache';
import { clients, scenario, run } from '../../tools/wall-load';

const wall = { name: 'stage', asset: 'a'.repeat(24), source: 'wall', zoom: 5 };
const origins = ['http://127.0.0.1:12345'];

test('64 rectangular screens cover 768 distinct cells plus separate controller overviews', () => {
    const plan = scenario.parse({ origins, walls: [{ ...wall, controllers: 2 }] });
    const group = clients(plan.walls[0]);
    expect(group.length).toBe(66);
    expect(new Set(group.slice(0, 64).flatMap((c) => c.paths)).size).toBe(768);
    expect(group[63].paths[11]).toEndWith('/5/31/23');
    expect(group[65].paths[0]).toEndWith('/0/0/0');
    expect(scenario.safeParse({ origins, walls: [{ ...wall, columns: 64 }] }).success).toBe(false);
    expect(scenario.safeParse({ origins: ['https://host/path'], walls: [wall] }).success).toBe(
        false
    );
});

test('failed tiles fail the round and recovery is recorded on the next complete round', async () => {
    let n = 0;
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch() {
            if (!n++) return new Response(null, { status: 503 });
            return new Response('RIFF0000WEBP', { headers: { 'content-type': 'image/webp' } });
        }
    });
    try {
        const report = await run(
            scenario.parse({
                origins: [server.url.origin],
                pauseMs: 1,
                walls: [{ ...wall, columns: 1, rows: 1, down: 1, across: 1, controllers: 1 }]
            })
        );
        expect(report.ok).toBe(false);
        expect(report.rounds[0].walls[0].errors).toEqual({ '503': 1 });
        expect(report.rounds[1].ok).toBe(true);
        expect(report.rounds[1].recoveredAfterMs).toBeGreaterThanOrEqual(0);
        expect(report.rounds[1].walls[0].controllerMs).not.toBeNull();
    } finally {
        server.stop(true);
    }
});

test('cache counters separate cache hits, joined demand, dropped speculation and failed upstream reads', async () => {
    const cache = createTileCache({ concurrency: 1 });
    const load = () => cache.origin(async () => new Uint8Array(4));
    await Promise.all([cache('a', load), cache('a', load)]);
    await cache('a', load);
    await assert.rejects(cache('b', load, 'prefetch'), /Prefetch busy/);
    await assert.rejects(
        cache('c', () =>
            cache.origin(async () => {
                throw Error('offline');
            })
        ),
        /offline/
    );
    expect(cache.stats()).toMatchObject({
        reads: 5,
        hits: 1,
        joined: 1,
        prefetch: 1,
        rejected: 1,
        originReads: 2,
        originBytes: 4,
        originErrors: 1,
        active: 0,
        queued: 0
    });
});
