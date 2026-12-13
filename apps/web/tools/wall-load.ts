import { readFile } from 'node:fs/promises';

import { MongoClient, type Db } from 'mongodb';
import { z } from 'zod';

import type { Member } from '../src/server/cluster/registry';

const count = z.number().int().min(1).max(128);
const offset = z.number().int().min(0).max(1_000_000).default(0);
export const scenario = z
    .object({
        origins: z
            .array(
                z.url().refine((value) => {
                    const url = new URL(value);
                    return (
                        value === url.origin &&
                        (url.protocol === 'https:' ||
                            (url.protocol === 'http:' &&
                                ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
                    );
                }, 'Use an HTTPS origin or HTTP loopback without trailing slash')
            )
            .min(1)
            .max(8),
        rounds: count.default(2),
        pauseMs: z.number().int().min(0).max(60000).default(1000),
        timeoutMs: z.number().int().min(100).max(60000).default(15000),
        budgetMs: z.number().int().positive().optional(),
        walls: z
            .array(
                z
                    .object({
                        name: z.string().min(1).max(64),
                        asset: z.string().regex(/^[a-f0-9]{24}$/),
                        source: z.string().regex(/^[a-zA-Z0-9_-]+$/),
                        zoom: z.number().int().min(0).max(30),
                        x: offset,
                        y: offset,
                        columns: count.default(8),
                        rows: count.default(8),
                        across: count.default(4),
                        down: count.default(3),
                        controllers: z.number().int().min(0).max(16).default(0)
                    })
                    .strict()
            )
            .min(1)
            .max(8)
    })
    .strict()
    .refine(
        (s) => new Set(s.walls.map((w) => w.name)).size === s.walls.length,
        'Use distinct wall names'
    )
    .refine(
        (s) =>
            s.walls.reduce(
                (n, w) => n + w.rows * w.columns * w.across * w.down + w.controllers,
                0
            ) <= 2048,
        'Limit each round to 2048 requests'
    );
type Plan = z.output<typeof scenario>;
type Wall = Plan['walls'][number];

export function clients(w: Wall) {
    const base = '/api/image-tiles/' + w.asset + '/' + w.source + '/';
    return Array.from({ length: w.columns * w.rows + w.controllers }, (_, i) => {
        const controller = i >= w.columns * w.rows;
        const x = w.x + (i % w.columns) * w.across,
            y = w.y + Math.floor(i / w.columns) * w.down;
        const paths = controller
            ? [base + '0/0/0']
            : Array.from(
                  { length: w.across * w.down },
                  (_, j) =>
                      base + [w.zoom, x + (j % w.across), y + Math.floor(j / w.across)].join('/')
              );
        return { controller, paths };
    });
}

function timings(values: number[]) {
    if (!values.length) return null;
    values.sort((a, b) => a - b);
    const at = (p: number) => values[Math.ceil(values.length * p) - 1];
    return { p50: at(0.5), p95: at(0.95), max: at(1) };
}

async function sample(db: Db) {
    // This standalone reader must never initialize the application database or its write credentials.
    // oxlint-disable-next-line repo/no-direct-db-collection
    return db
        .collection<Member>('vizzyClusterMembers')
        .find(
            { metrics: { $type: 'object' }, $expr: { $gt: ['$expires', '$$NOW'] } },
            { projection: { node: 1, metrics: 1, seen: 1 } }
        )
        .toArray();
}
type Samples = Awaited<ReturnType<typeof sample>>;

export function changes(before: Samples, after: Samples) {
    return [...new Set([...before, ...after].map((m) => m._id))].map((boot) => {
        const start = before.find((m) => m._id === boot),
            end = after.find((m) => m._id === boot);
        const a = start?.metrics,
            b = end?.metrics;
        const identity = { boot, node: (end ?? start)!.node };
        if (!a || !b) return { ...identity, state: a ? 'departed' : 'joined' };
        if (end!.seen <= start!.seen) return { ...identity, state: 'stale' };
        const keys = [
            'reads',
            'hits',
            'joined',
            'prefetch',
            'rejected',
            'evictions',
            'peerAttempts',
            'peerHits',
            'peerBytes',
            'servedBytes',
            'originReads',
            'originBytes',
            'originErrors',
            'originMs',
            'cpuMs'
        ] as const;
        return {
            ...identity,
            state: 'sampled',
            from: start!.seen,
            to: end!.seen,
            delta: Object.fromEntries(keys.map((k) => [k, b[k] - a[k]])),
            gauges: {
                screens: b.screens,
                rssBytes: b.rssBytes,
                used: b.used,
                active: b.active,
                queued: b.queued,
                peakQueueSinceBoot: b.peakQueue
            }
        };
    });
}

async function nextSample(db: Db, boundary: Samples) {
    const deadline = performance.now() + 12000;
    while (boundary.length) {
        await Bun.sleep(500);
        const after = await sample(db);
        if (!boundary.some((b) => after.some((a) => a._id === b._id && a.seen <= b.seen)))
            return after;
        if (performance.now() >= deadline)
            throw Error('Timed out waiting for fresh gateway metrics');
    }
    return boundary;
}

export async function run(plan: Plan, db?: Db, onRound?: (result: unknown) => void) {
    const before = db ? await nextSample(db, await sample(db)) : [];
    if (db && !before.length)
        throw Error('No active gateway metrics. Check the staging database and gateway startup.');
    const startedAt = new Date();
    const rounds = [];
    let lastFailure: number | undefined;

    for (let round = 1; round <= plan.rounds; round++) {
        if (round > 1) await Bun.sleep(plan.pauseMs);
        let seq = 0;
        const start = performance.now();
        const elapsed = () => Math.round(performance.now() - start);
        const walls = await Promise.all(
            plan.walls.map(async (w) => {
                const results = await Promise.all(
                    clients(w).map(async ({ controller, paths }, i) => {
                        const origin = seq++ % plan.origins.length;
                        const tiles = await Promise.all(
                            paths.map(async (path) => {
                                const signal = AbortSignal.timeout(plan.timeoutMs);
                                try {
                                    const res = await fetch(plan.origins[origin] + path, {
                                        signal,
                                        redirect: 'manual'
                                    });
                                    if (
                                        res.status !== 200 ||
                                        res.headers.get('content-type')?.split(';')[0] !==
                                            'image/webp'
                                    ) {
                                        await res.body?.cancel();
                                        return {
                                            error:
                                                res.status === 200 ? 'content' : String(res.status)
                                        };
                                    }
                                    const bytes = new Uint8Array(await res.arrayBuffer());
                                    const tag = new TextDecoder().decode(bytes.subarray(0, 12));
                                    if (!tag.startsWith('RIFF') || !tag.endsWith('WEBP'))
                                        return { error: 'payload' };
                                    return { ms: elapsed(), bytes: bytes.length };
                                } catch {
                                    return { error: signal.aborted ? 'timeout' : 'transport' };
                                }
                            })
                        );
                        return { controller, origin, i, tiles, ms: elapsed() };
                    })
                );
                const tiles = results.flatMap((r) => r.tiles);
                const errors: Record<string, number> = {};
                for (const t of tiles) if (t.error) errors[t.error] = (errors[t.error] ?? 0) + 1;
                const complete = results.filter((r) => r.tiles.every((t) => !t.error));
                const ms = elapsed();
                const failed = results
                    .filter((r) => r.tiles.some((t) => t.error))
                    .map((r) => ({ client: r.i, origin: r.origin }));
                return {
                    wall: w.name,
                    ms,
                    ok: !failed.length && (!plan.budgetMs || ms <= plan.budgetMs),
                    requests: tiles.length,
                    bytes: tiles.reduce((n, t) => n + (t.bytes ?? 0), 0),
                    errors,
                    failed,
                    tileMs: timings(tiles.flatMap((t) => (t.ms === undefined ? [] : [t.ms]))),
                    screenMs: timings(complete.filter((r) => !r.controller).map((r) => r.ms)),
                    controllerMs: timings(complete.filter((r) => r.controller).map((r) => r.ms))
                };
            })
        );
        const ok = walls.every((w) => w.ok);
        const completed = Date.now();
        const result = {
            round,
            startedMs: completed - startedAt.getTime() - elapsed(),
            walls,
            ok,
            recoveredAfterMs: ok && lastFailure !== undefined ? completed - lastFailure : null
        };
        if (!ok) lastFailure ??= completed;
        else lastFailure = undefined;
        rounds.push(result);
        onRound?.(result);
    }
    const finishedAt = new Date();
    // Wait for every surviving member to publish a post-run sample, even
    // when an entire warm burst fits inside one heartbeat.
    let gateways;
    if (db) {
        gateways = changes(before, await nextSample(db, await sample(db)));
    }
    return {
        startedAt,
        finishedAt,
        rounds,
        gateways,
        ok:
            rounds.every((r) => r.ok) &&
            (!gateways ||
                (gateways.some((g) => g.state === 'sampled') &&
                    !gateways.some((g) => g.state === 'stale')))
    };
}

if (import.meta.main) {
    const [file, flag] = process.argv.slice(2);
    if (!file) throw Error('Pass a staging scenario JSON path and optionally --run');
    const plan = scenario.parse(JSON.parse(await readFile(file, 'utf8')));
    if (flag === undefined) {
        console.log(
            JSON.stringify(
                {
                    plan,
                    requestsPerRound: plan.walls.reduce(
                        (n, w) => n + w.rows * w.columns * w.across * w.down + w.controllers,
                        0
                    )
                },
                null,
                2
            )
        );
    } else {
        if (flag !== '--run') throw Error('Expected --run');
        const uri = process.env.VIZZY_LOAD_MONGO;
        const client = uri ? new MongoClient(uri, { serverSelectionTimeoutMS: 5000 }) : undefined;
        try {
            const report = await run(plan, client?.db(), (r) => console.error(JSON.stringify(r)));
            console.log(JSON.stringify(report, null, 2));
            if (!report.ok) process.exitCode = 1;
        } finally {
            await client?.close();
        }
    }
}
