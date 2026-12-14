import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { MongoClient, ObjectId } from 'mongodb';

import { compile } from '../src/server/workspace/build';
import { diagnostics } from '../src/server/workspace/diagnostics';
import { feedBroker } from '../src/server/workspace/feed';
import { executionAvailable } from '../src/server/workspace/isolate';
import { openStorage, StoreConflict, type Partition } from '../src/server/workspace/persistence';
import {
    claim,
    checkpoint,
    publicSnapshot,
    scheduler,
    type Run
} from '../src/server/workspace/runs';
import { repository } from '../src/server/workspace/store';

const uri = process.env.VIZZY_TEST_MONGO;
if (!uri) throw Error('Set VIZZY_TEST_MONGO to a disposable replica set');
const client = await MongoClient.connect(uri);
const childMode = process.argv[2] === '--owner';
if (childMode) assert.match(process.argv[3], /^vizzy_continuity_[a-f0-9]{32}$/);
const fixture = client.db(
    childMode ? process.argv[3] : 'vizzy_continuity_' + randomUUID().replaceAll('-', '')
);
const storage = { client, partitions: fixture.collection<Partition>('workspacePartitions') };
const runs = fixture.collection<Run>('workspaceRuns');
const project = childMode ? process.argv[4] : new ObjectId().toString();
const one = scheduler(runs, 'one', storage),
    two = scheduler(runs, 'two', storage);
const repo = repository(
    {
        heads: fixture.collection('heads'),
        objects: fixture.collection('objects'),
        access: fixture.collection('access')
    },
    null,
    project
);
function broker(port: number) {
    return feedBroker(
        runs,
        async () => true,
        () => new WebSocket('ws://127.0.0.1:' + port)
    );
}
if (childMode) {
    const owner = broker(Number(process.argv[5]));
    const release = JSON.parse(process.argv[6]);
    for (;;) {
        const sample = await owner.sample(project);
        if (sample?.transactions.length)
            await one.step(repo, release, 'backend', 'simulated', undefined, sample);
        await Bun.sleep(500);
    }
}
try {
    const snapshot = () => openStorage(storage, project, 'alpha');
    const old = await snapshot();
    const insert = { scope: 'project', name: 'demo', key: 'first', expected: null, value: 5 };
    const write = old.prepare({ changes: [insert, { ...insert, scope: 'wall' }] });
    const expired = await claim(runs, 'fence', 'one');
    assert.ok(expired);
    await runs.updateOne({ _id: 'fence' }, { $set: { until: new Date(0), commands: ['1'] } });
    const winner = await claim(runs, 'fence', 'two');
    assert.ok(winner);
    assert.equal(await write.save((tx) => checkpoint(runs, expired, 9, 0, false, tx)), false);
    assert.equal((await snapshot()).records.length, 0);
    assert.ok(await write.save((tx) => checkpoint(runs, winner, 5, 0, false, tx)));
    const next = await snapshot();
    assert.equal(next.records.length, 2);
    assert.equal((await openStorage(storage, project, 'beta')).records.length, 1);
    assert.equal((await openStorage(storage, 'other', 'alpha')).records.length, 0);
    const task = await openStorage(storage, project);
    assert.throws(() => task.prepare({ changes: [{ ...insert, scope: 'wall' }] }));
    assert.throws(() => task.prepare({ changes: [insert] }));
    assert.throws(() =>
        task.prepare({ changes: [{ ...insert, key: 'large', value: 'x'.repeat(66000) }] })
    );
    const update = { ...insert, expected: task.records[0].version, value: 6 };
    const change = task.prepare({ changes: [update] });
    const loser = await claim(runs, 'fence', 'one');
    assert.ok(loser);
    assert.ok(await change.save(async () => true));
    await assert.rejects(
        next.prepare({ changes: [{ ...update, value: 7 }] }).save(async (session) => {
            await runs.updateOne({ _id: 'fence' }, { $set: { commands: [] } }, { session });
            return checkpoint(runs, loser, 7, 0, false, session);
        }),
        StoreConflict
    );
    const intact = await runs.findOne({ _id: 'fence' });
    assert.equal(intact?.state, '5');
    assert.deepEqual(intact?.commands, ['1']);
    assert.equal((await snapshot()).records[0].value, 6);
    const clean = await snapshot();
    await clean
        .prepare({ changes: [{ ...update, expected: clean.records[0].version, remove: true }] })
        .save(async () => true);
    assert.equal((await openStorage(storage, project)).records.length, 0);
    console.log('PASS isolation, version checks, stale owner rejection and transaction rollback');
    if (await executionAvailable()) {
        const source = await readFile(
            new URL('../../../packages/sdk/example/server/index.ts', import.meta.url),
            'utf8'
        );
        const bundle = await compile(
            new Map([
                ['server/index.ts', source],
                [
                    'tasks/Report.ts',
                    `export default ({store})=>{
                const count=store.collection('bitcoin').get('summary').value.updates;
                store.collection('reports').set('result',count,null);
                return {count};
            }`
                ]
            ]),
            { sdk: 1, schedules: { Report: 60 } }
        );
        const artifact = await repo.put(Buffer.from(JSON.stringify(bundle)));
        const release = {
            _id: 'release',
            artifact,
            project,
            source: 'test',
            stage: 'stage',
            tasks: ['Report'],
            backend: true,
            approvedBy: 'test',
            created: new Date()
        };
        const feed = (hash: string) => ({
            transactions: [{ hash: hash.repeat(64), time: 1, outputs: 1, satoshis: 1 }],
            updated: 1
        });
        const step = (gateway: typeof one, wall: string, hash: string, version = release) =>
            gateway.step(repo, version, 'backend', wall, undefined, feed(hash));
        await step(one, 'alpha', 'a');
        await step(two, 'beta', 'a');
        for (const wall of ['alpha', 'beta'])
            assert.equal((await publicSnapshot(runs, 'release', wall))?.updates, 1);
        one.prune(new Set());
        await runs.updateOne({ _id: 'release:backend:alpha' }, { $set: { until: new Date(0) } });
        await step(two, 'alpha', 'b');
        assert.equal((await publicSnapshot(runs, 'release', 'alpha'))?.updates, 2);
        await step(one, 'alpha', 'b', { ...release, _id: 'next' });
        assert.equal((await publicSnapshot(runs, 'next', 'alpha'))?.updates, 2);
        await Promise.all([
            one.step(repo, release, 'task', 'Report'),
            two.step(repo, release, 'task', 'Report')
        ]);
        assert.equal((await runs.findOne({ _id: 'release:task:Report' }))?.state, '{"count":2}');
        assert.equal((await snapshot()).records.find((r) => r.name === 'reports')?.value, 2);
        console.log(
            'PASS isolated Bitcoin example on two walls, owner takeover, release change and scheduled report'
        );
        const slow = await repo.put(
            Buffer.from(
                JSON.stringify({
                    ...bundle,
                    programs: [
                        {
                            kind: 'task',
                            name: 'Report',
                            code: 'globalThis.invoke=()=>{while(true){}}'
                        }
                    ]
                })
            )
        );
        await one.step(repo, { ...release, _id: 'timeout', artifact: slow }, 'task', 'Report');
        const timeout = (await diagnostics(runs, project)).recent.find(
            (r) => r.id === 'timeout:task:Report'
        )!;
        assert.equal(timeout.lastFailure, 'execution deadline');
        assert.equal(timeout.failures, 1);
        assert.ok(
            timeout.error &&
                !timeout.active &&
                timeout.due &&
                timeout.updated &&
                timeout.due - timeout.updated === 30000
        );
        console.log(
            'PASS timed out task fenced, failure classified and retry scheduled',
            timeout.durationMs,
            'ms'
        );
        if (process.argv.includes('--crash')) {
            one.prune(new Set());
            two.prune(new Set());
            let connections = 0;
            const upstream = Bun.serve({
                hostname: '127.0.0.1',
                port: 0,
                fetch(req, server) {
                    return server.upgrade(req)
                        ? undefined
                        : new Response('WebSocket required', { status: 400 });
                },
                websocket: {
                    open() {
                        connections++;
                    },
                    message(socket) {
                        socket.send(
                            JSON.stringify({
                                op: 'utx',
                                x: {
                                    hash: (connections === 1 ? 'c' : 'd').repeat(64),
                                    time: 1,
                                    out: [{ value: 7 }]
                                }
                            })
                        );
                    }
                }
            });
            const peer = broker(upstream.port!);
            const child = Bun.spawn(
                [
                    process.execPath,
                    '--no-env-file',
                    '--conditions=production',
                    import.meta.path,
                    '--owner',
                    fixture.databaseName,
                    project,
                    String(upstream.port),
                    JSON.stringify(release)
                ],
                { stdout: 'inherit', stderr: 'inherit' }
            );
            try {
                const deadline = Date.now() + 30000;
                while ((await publicSnapshot(runs, 'release', 'simulated'))?.updates !== 3) {
                    assert.ok(
                        child.exitCode === null && Date.now() < deadline,
                        'Worker did not publish'
                    );
                    await Bun.sleep(250);
                }
                assert.equal((await peer.sample(project))?.transactions.length, 1);
                assert.equal(connections, 1);
                child.kill('SIGKILL');
                await child.exited;
                const started = Date.now();
                while (true) {
                    assert.ok(
                        Date.now() - started < 25000,
                        'Timed out waiting for a new feed owner'
                    );
                    const sample = await peer.sample(project);
                    if (sample?.transactions.length === 2) {
                        await two.step(repo, release, 'backend', 'simulated', undefined, sample);
                        break;
                    }
                    await Bun.sleep(500);
                }
                assert.equal(connections, 2);
                const report = await diagnostics(runs, project);
                const recovered = report.recent.find((r) => r.id === 'release:backend:simulated')!;
                assert.equal(recovered.recoveries, 1);
                assert.ok(recovered.active && recovered.resumed);
                assert.ok(
                    report.recent.every((r) => !('state' in r || 'commands' in r || 'attempt' in r))
                );
                assert.deepEqual((await diagnostics(runs, 'other')).recent, []);
                assert.equal((await publicSnapshot(runs, 'release', 'simulated'))?.updates, 4);
                console.log(
                    'PASS process loss and automatic recovery after',
                    Date.now() - started,
                    'ms'
                );
            } finally {
                if (child.exitCode === null && !child.signalCode) child.kill();
                await child.exited;
                peer.stop();
                upstream.stop(true);
            }
        }
    } else console.log('SKIP Linux-only isolated build and takeover');
} finally {
    one.prune(new Set());
    two.prune(new Set());
    await fixture.dropDatabase();
    await client.close();
}
