/// <reference types="bun" />
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { MongoClient, ObjectId } from 'mongodb';

import { compile } from '../src/server/workspace/build';
import { debugInvocation } from '../src/server/workspace/debug';
import { diagnostics } from '../src/server/workspace/diagnostics';
import { feedBroker } from '../src/server/workspace/feed';
import { executionAvailable } from '../src/server/workspace/isolate';
import { openStorage, StoreConflict, type Partition } from '../src/server/workspace/persistence';
import { placement, servicePlan, pressureMonitor } from '../src/server/workspace/placement';
import {
    claim,
    controlTask,
    checkpoint,
    publicSnapshot,
    scheduler,
    type Run
} from '../src/server/workspace/runs';
import { repository } from '../src/server/workspace/store';
import { recentEvents, type Journal } from '../src/server/workspace/trace';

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
const journal = fixture.collection<Journal>('journal');
const one = scheduler(runs, 'one', storage, journal),
    two = scheduler(runs, 'two', storage);
const repo = repository(
    {
        client: client,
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
        async () => [
            { name: 'ticker', url: 'wss://example.invalid', subscribe: 'start', digest: 'fixture' }
        ],
        () => new WebSocket('ws://127.0.0.1:' + port)
    );
}
if (childMode) {
    const owner = broker(Number(process.argv[5]));
    const release = JSON.parse(process.argv[6]);
    for (;;) {
        const sample = await owner.sample(project);
        if (sample?.ticker?.messages.length)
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
    // An external service may acknowledge a side effect before the owner dies.
    // Simulate a receiver that honours the operation key on a replay.
    const receiver = new Map<string, number>();
    const invocation = 'handoff:task:Publish';
    const crashed = await claim(runs, invocation, 'gone');
    assert.ok(crashed?.operation);
    receiver.set(crashed.operation, 1);
    await runs.updateOne({ _id: invocation }, { $set: { until: new Date(0) } });
    const contenders = await Promise.all(
        Array.from({ length: 12 }, (_, n) => claim(runs, invocation, 'candidate-' + n))
    );
    const owners = contenders.filter((run): run is Run => !!run);
    assert.equal(owners.length, 1);
    const resumed = owners[0];
    assert.equal(resumed.operation, crashed.operation);
    assert.notEqual(resumed.attempt, crashed.attempt);
    if (!receiver.has(resumed.operation!)) receiver.set(resumed.operation!, 1);
    assert.equal(receiver.size, 1);
    assert.equal(await checkpoint(runs, crashed, 1, 0), false);
    assert.equal(await checkpoint(runs, resumed, 2, 0), true);
    assert.equal((await runs.findOne({ _id: invocation }))?.state, '2');
    console.log('PASS twelve competing owners, stale checkpoint and operation replay');
    if (await executionAvailable()) {
        const source = await readFile(
            new URL('../tests/fixtures/telemetry.ts', import.meta.url),
            'utf8'
        );
        const bundle = await compile(
            new Map([
                ['server/index.ts', source],
                [
                    'server/services/Stream.ts',
                    'export default (state,event)=>({private:(state.private??0)+1,public:{source:event.source,count:(state.private??0)+1}})'
                ],
                [
                    'tasks/Long.ts',
                    `export default ({operation,store},previous)=>{
 if(!previous?.cursor)return {continueWith:{cursor:1,operation},progress:50};
 if(previous.operation!==operation)throw Error('lost operation');
 const results=store.collection('results');
 results.set(operation,'published',null);
 return {done:true};
}`
                ],
                [
                    'tasks/Report.ts',
                    `export default ({store})=>{
                const count=store.collection('samples').get('summary').value.updates;
                store.collection('reports').set('result',count,null);
                return {count};
            }`
                ]
            ]),
            { sdk: 1, schedules: { Report: 60, Long: 60 } }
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
        const service = {
            ...release,
            _id: 'initial',
            source: 'vfs-a',
            services: { Stream: { mode: 'always' as const, warm: true, version: 1 } }
        };
        const nextService = { ...service, _id: 'second', source: 'vfs-b' };
        const plan = {
            defaultStageId: 'stage',
            stages: [{ id: 'stage', publishedCommitId: 'initial' }]
        };
        assert.equal(servicePlan(service, plan, false).length, 1);
        assert.equal(servicePlan(nextService, plan, true).length, 0);
        assert.equal(servicePlan(service, { ...plan, defaultStageId: 'other' }, true).length, 0);
        assert.equal(
            servicePlan(
                { ...service, services: { Stream: { mode: 'demand', warm: false, version: 1 } } },
                plan,
                false
            ).length,
            0
        );
        const pressure = pressureMonitor();
        assert.equal(pressure(1.5, 0.5), true);
        assert.equal(pressure(1, 0.3), true);
        assert.equal(pressure(0.5, 0.25), false);
        assert.equal(pressure(0.5, 0.02), true);
        const nodes = ['a', 'b', 'c'].map((node, i) => ({
            node,
            boot: node,
            capacity: i + 1,
            free: 1
        }));
        assert.deepEqual(placement('stream', nodes), placement('stream', [...nodes].reverse()));
        let selected = service._id,
            changeDuringTick = false;
        const runner = (owner: string) =>
            scheduler(runs, owner, storage, undefined, undefined, {
                published: async (r, tx) => {
                    if (tx && changeDuringTick) {
                        selected = nextService._id;
                        changeDuringTick = false;
                    }
                    return selected === r._id;
                }
            });
        const a = runner('primary'),
            b = runner('standby');
        const row = async () => (await runs.findOne({ _id: project + ':service:Stream' }))!;
        const tick = (r: typeof a, version = service) => r.step(repo, version, 'service', 'Stream');
        await Promise.all([tick(a), tick(b)]);
        const first = await row();
        assert.equal(first.source, 'vfs-a');
        assert.equal(first.sequence, 1);
        const [leader, backup] = first.owner === 'primary' ? [a, b] : [b, a];
        changeDuringTick = true;
        await tick(leader);
        assert.equal((await row()).sequence, 1, 'late old checkpoint must be discarded');
        for (let i = 0; i < 20 && (await row()).until.getTime() > Date.now(); i++)
            await Bun.sleep(50);
        await tick(backup, nextService);
        const switched = await row();
        assert.equal(switched.source, 'vfs-b');
        assert.equal(JSON.parse(switched.state!).private, 2);
        assert.equal(await checkpoint(runs, first, {}, 0), false);
        selected = service._id;
        backup.prune(new Set());
        for (let i = 0; i < 20 && (await row()).until.getTime() > Date.now(); i++)
            await Bun.sleep(50);
        await tick(leader);
        assert.equal((await row()).source, 'vfs-a');
        assert.equal(JSON.parse((await row()).state!).private, 3);
        leader.prune(new Set());
        console.log(
            'PASS single service without walls, fenced source switch, stateful handover and rollback'
        );
        const long = { ...release, _id: 'long', tasks: ['Long'] };
        const runId = 'long:task:Long';
        const runState = async () => (await runs.findOne({ _id: runId }))!;
        await one.step(repo, long, 'task', 'Long');
        const partial = await runState();
        assert.equal(partial.status, 'pending');
        assert.equal(partial.progress, 50);
        assert.ok(await controlTask(runs, project, runId, partial.controlVersion!, 'cancel'));
        assert.ok(await controlTask(runs, project, runId, partial.controlVersion!, 'cancel'));
        assert.equal(await checkpoint(runs, partial, 'stale', 0), false);
        assert.equal(await claim(runs, runId, 'peer'), null);
        assert.ok(
            await controlTask(runs, project, runId, (await runState()).controlVersion!, 'restart')
        );
        await one.step(repo, long, 'task', 'Long');
        const retry = await runState();
        assert.notEqual(retry.operation, partial.operation);
        assert.equal(
            await controlTask(runs, project, runId, partial.controlVersion!, 'cancel'),
            false
        );
        await runs.updateOne({ _id: runId }, { $set: { due: new Date(0) } });
        const conflicts = scheduler(runs, 'conflicted', storage, undefined, async () => {
            throw new StoreConflict();
        });
        await conflicts.step(repo, long, 'task', 'Long');
        const retriable = await runState();
        assert.equal(retriable.status, 'pending');
        assert.equal(retriable.operation, retry.operation);
        assert.equal(retriable.progress, 50);
        const lost = (await claim(runs, runId, 'lost'))!;
        assert.equal(lost.operation, retry.operation);
        assert.equal(lost.controlVersion, retry.controlVersion);
        assert.notEqual(lost.controlVersion, lost.attempt);
        await runs.updateOne({ _id: runId }, { $set: { until: new Date(0) } });
        await Promise.all([
            one.step(repo, long, 'task', 'Long'),
            two.step(repo, long, 'task', 'Long')
        ]);
        assert.equal((await runState()).status, 'complete');
        assert.equal((await runState()).progress, 100);
        assert.equal(await checkpoint(runs, lost, 'stale', 0), false);
        assert.deepEqual(
            (await snapshot()).records.filter((r) => r.name === 'results').map((r) => r.key),
            [retry.operation]
        );
        console.log(
            'PASS task cancellation, restart, checkpoint recovery and one committed result'
        );
        const feed = (hash: string) => ({
            ticker: { messages: [{ sequence: 1, data: hash.repeat(64) }], updated: 1 }
        });
        const step = (gateway: typeof one, wall: string, hash: string, version = release) =>
            gateway.step(repo, version, 'backend', wall, undefined, feed(hash));
        await step(one, 'alpha', 'a');
        await step(two, 'beta', 'a');
        for (const wall of ['alpha', 'beta'])
            assert.equal((await publicSnapshot(runs, 'release', wall))?.updates, 1);
        const commandWall = async (...actions: string[]) =>
            runs.updateOne(
                { _id: 'release:backend:alpha' },
                {
                    $set: {
                        commands: actions.map((input) =>
                            JSON.stringify({ entry: 'controller/Project', input })
                        )
                    }
                }
            );
        await commandWall('pause', 'value');
        await step(one, 'alpha', 'b');
        const paused = await publicSnapshot(runs, 'release', 'alpha');
        assert.equal(paused?.paused, true);
        assert.equal(paused?.metric, 'value');
        assert.equal(paused?.latest, 'a'.repeat(64));
        assert.equal((await publicSnapshot(runs, 'release', 'beta'))?.paused, false);
        await commandWall('resume');
        one.prune(new Set());
        await runs.updateOne({ _id: 'release:backend:alpha' }, { $set: { until: new Date(0) } });
        await step(two, 'alpha', 'b');
        const recoveredDisplay = await publicSnapshot(runs, 'release', 'alpha');
        assert.equal(recoveredDisplay?.updates, 2);
        assert.equal(recoveredDisplay?.metric, 'value');
        assert.equal(recoveredDisplay?.paused, false);
        await step(one, 'alpha', 'b', { ...release, _id: 'next' });
        assert.equal((await publicSnapshot(runs, 'next', 'alpha'))?.updates, 2);
        await Promise.all([
            one.step(repo, release, 'task', 'Report'),
            two.step(repo, release, 'task', 'Report')
        ]);
        assert.equal((await runs.findOne({ _id: 'release:task:Report' }))?.state, '{"count":2}');
        assert.equal((await snapshot()).records.find((r) => r.name === 'reports')?.value, 2);
        console.log(
            'PASS isolated telemetry fixture on two walls, owner takeover, release change and scheduled report'
        );
        const files = new Map<string, string>();
        for (const path of [
            'project/screen.tsx',
            'project/controller.tsx',
            'server/index.ts',
            'server/functions/Report.ts',
            'tasks/Summary.ts'
        ]) {
            files.set(
                path,
                await readFile(new URL('../tests/fixtures/pulse/' + path, import.meta.url), 'utf8')
            );
        }
        files.set(
            'server/functions/Fail.ts',
            "import fail from '../../shared'\nexport default ()=>fail()"
        );
        files.set(
            'shared.ts',
            "export default function fail(){\n console.warn('test');\n throw Error('Expected failure')\n}"
        );
        const pulse = await compile(files, { sdk: 1, schedules: { Summary: 60 } });
        assert.deepEqual(
            await compile(files, { sdk: 1, schedules: { Summary: 60 } }),
            pulse,
            'Rebuilding identical sources must produce the same release'
        );
        assert.deepEqual(
            pulse.programs.find((p: { name: string }) => p.name === 'Fail')?.dependencies,
            ['shared.ts']
        );
        const hash = await repo.put(Buffer.from(JSON.stringify(pulse)));
        const test = (path: string, sample: unknown) =>
            debugInvocation(repo, { artifact: hash, path, sample });
        const error = await test('server/functions/Fail.ts', {});
        assert.equal(error.exception, 'Expected failure');
        assert.match(error.location ?? '', /^shared.ts:3:/);
        assert.deepEqual(error.logs, ['warn test']);
        const reportTest = await test('server/functions/Report.ts', {
            tasks: { Summary: { votes: 5 } }
        });
        assert.ok('output' in reportTest);
        assert.equal(reportTest.output, 5);
        const command = { entry: 'controller/Project', input: 'vote' };
        const dry = await test('server/index.ts', { input: { commands: [command] } });
        assert.ok('output' in dry);
        assert.equal((dry.output as { changes: unknown[] }).changes.length, 1);
        assert.equal(
            (await snapshot()).records.some((r) => r.name === 'pulse'),
            false
        );
        assert.deepEqual(await recentEvents(journal, project), []);
        const live = { ...release, _id: 'pulse', artifact: hash, tasks: ['Summary'] };
        one.prune(new Set());
        two.prune(new Set());
        await one.step(repo, live, 'backend', 'demo');
        await runs.updateOne(
            { _id: 'pulse:backend:demo' },
            { $push: { commands: JSON.stringify(command) } }
        );
        await one.step(repo, live, 'backend', 'demo');
        assert.equal((await publicSnapshot(runs, 'pulse', 'demo'))?.votes, 1);
        await one.step(repo, live, 'task', 'Summary');
        assert.equal((await runs.findOne({ _id: 'pulse:task:Summary' }))?.state, '{"votes":1}');
        for (let n = 0; n < 30 && (await recentEvents(journal, project)).length < 2; n++)
            await Bun.sleep(50);
        const events = await recentEvents(journal, project);
        assert.ok(
            events.some(
                (e) => e.path === 'server/index.ts' && e.logs.includes('info Votes recorded 1')
            )
        );
        assert.ok(
            events.some(
                (e) => e.path === 'tasks/Summary.ts' && e.logs.includes('info Latest tally 1')
            )
        );
        assert.deepEqual(await recentEvents(journal, 'other'), []);
        console.log(
            'PASS deterministic builds, mapped exception in imported source, dry run isolation and live Pulse backend, task and console'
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
                timeout.due - timeout.updated === 30000,
            JSON.stringify(timeout)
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
                        socket.send(JSON.stringify((connections === 1 ? 'c' : 'd').repeat(64)));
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
                const shared = await peer.sample(project);
                assert.equal(shared?.ticker?.messages.length, 1);
                const companion = 'release:backend:companion';
                await two.step(repo, release, 'backend', 'companion', undefined, shared);
                await runs.updateOne(
                    { _id: companion },
                    {
                        $push: {
                            commands: JSON.stringify({
                                entry: 'controller/Project',
                                input: 'value'
                            })
                        }
                    }
                );
                assert.equal(
                    (await diagnostics(runs, project)).recent.find((r) => r.id === companion)
                        ?.pending,
                    1
                );
                await two.step(repo, release, 'backend', 'companion', undefined, shared);
                assert.equal((await publicSnapshot(runs, 'release', 'companion'))?.metric, 'value');
                assert.equal(
                    (await publicSnapshot(runs, 'release', 'simulated'))?.metric,
                    'outputs'
                );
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
                    if (sample?.ticker?.messages.length)
                        await two.step(repo, release, 'backend', 'companion', undefined, sample);
                    if (sample?.ticker?.messages.length === 2) {
                        await two.step(repo, release, 'backend', 'simulated', undefined, sample);
                        break;
                    }
                    await Bun.sleep(500);
                }
                assert.equal(connections, 2);
                const other = await publicSnapshot(runs, 'release', 'companion');
                assert.equal(other?.metric, 'value');
                assert.equal(other?.updates, 4);
                assert.equal(
                    (await publicSnapshot(runs, 'release', 'simulated'))?.metric,
                    'outputs'
                );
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
    } else if (process.env.TEST_WORKSPACE_RUNNER === '1')
        throw Error('Required Linux execution unavailable');
    else console.log('SKIP Linux-only isolated build and takeover');
} finally {
    one.prune(new Set());
    two.prune(new Set());
    await fixture.dropDatabase();
    await client.close();
}
