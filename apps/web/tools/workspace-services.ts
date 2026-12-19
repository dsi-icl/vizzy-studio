/// <reference types="bun" />
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { ObjectId } from 'mongodb';

import { workerLink } from './worker-link';

const url = new URL(process.env.VIZZY_TEST_MONGO!);
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
const worker = process.argv[2];
const database = process.argv[3] ?? 'vizzy_services_' + randomUUID().replaceAll('-', '');
assert.match(database, /^vizzy_services_[a-f0-9]{32}$/);
url.pathname = '/' + database;
process.env.SERVER_DATABASE_URL = url.href;
const { db } = await import('@repo/db');
const { collections, dbCol } = await import('../src/server/collections');
const { startCluster } = await import('../src/server/cluster/runtime');
const { claimCluster } = await import('../src/server/cluster/access');
const { routing } = await import('../src/server/workspace/routing');
const { startWorkspaceRuntime } = await import('../src/server/workspace/runtime');
const { compile } = await import('../src/server/workspace/build');
const { repository } = await import('../src/server/workspace/store');
const cluster = await startCluster({
    db: collections.cluster,
    node: worker || 'gateway',
    secret: process.env.SERVER_AUTH_SECRET!,
    host: '127.0.0.1',
    advertise: '127.0.0.1',
    port: 0,
    interval: 400,
    walls: () => new Map(),
    changed: () => {}
});
claimCluster(() => cluster.stop()).slot.current = cluster;
if (worker) {
    process.on('SIGUSR2', () => cluster.drain());
    const stop = startWorkspaceRuntime();
    process.once('SIGTERM', async () => {
        cluster.drain();
        await stop();
        await cluster.stop();
        await db.client.close();
    });
} else {
    const partition = process.env.TEST_WORKER_PARTITION === '1';
    const links = new Map<string, Awaited<ReturnType<typeof workerLink>>>();
    const workers = new Map<string, ReturnType<typeof Bun.spawn>>();
    function spawn(node: string) {
        const child = Bun.spawn(
            [
                process.execPath,
                '--no-env-file',
                '--conditions=production',
                import.meta.path,
                node,
                database
            ],
            {
                env: {
                    ...process.env,
                    VIZZY_NODE_ID: node,
                    VIZZY_TEST_MONGO: links.get(node)?.url ?? process.env.VIZZY_TEST_MONGO
                },
                stdout: 'inherit',
                stderr: 'inherit'
            }
        );
        workers.set(node, child);
        return child;
    }
    const wait = async (
        predicate: () => boolean | Promise<boolean>,
        reason: string,
        timeout = 15000
    ) => {
        const until = Date.now() + timeout;
        while (!(await predicate())) {
            assert.ok(Date.now() < until, reason);
            await Bun.sleep(80);
        }
    };
    const project = new ObjectId();
    const commit = new ObjectId();
    const id = String(project) + ':service:Stream';
    const row = () => collections.workspace.runs.findOne({ _id: id });
    let sequence = 0;
    cluster.workspace.listen((body, peer) =>
        routing.receive(body, peer, {
            snapshot: (s) => {
                if (s.id === id) sequence = Math.max(sequence, s.sequence);
            },
            standby() {},
            wake() {},
            async invoke() {
                throw Error('gateway has no runner');
            }
        })
    );
    try {
        const services = { Stream: { mode: 'always' as const, version: 1, warm: true } };
        const bundle = await compile(
            new Map([
                [
                    'server/services/Stream.ts',
                    'export default (s,e)=>({count:(s.count??0)+1,public:{generation:e.generation,count:(s.count??0)+1}})'
                ],
                ['server/functions/Double.ts', 'export default n=>n*2']
            ]),
            { sdk: 1, schedules: {}, services }
        );
        const artifact = await repository(collections.workspace, null, String(project)).put(
            Buffer.from(JSON.stringify(bundle))
        );
        // Seed a minimal raw document in this disposable database.
        const fixtureDb = db;
        await fixtureDb.collection('projects').insertOne({
            _id: project,
            _version: 3,
            defaultStageId: 'main',
            stages: [{ id: 'main', publishedCommitId: commit }]
        });
        await collections.workspace.releases.insertOne({
            _id: String(commit),
            stage: 'main',
            source: 'abc',
            artifact,
            project: String(project),
            tasks: [],
            services,
            backend: false,
            approvedBy: 'fixture',
            created: new Date()
        });
        if (partition) {
            assert.notEqual(process.env.TEST_WORKSPACE_ELECTION, '1');
            for (const node of ['a', 'b']) links.set(node, await workerLink(url));
        }
        spawn('a');
        spawn('b');
        await wait(
            () => routing.candidates(id).length === 2 && sequence >= 3,
            'No live service replication'
        );
        // A wall can have its own historical build without activating its service.
        const old = new ObjectId();
        const pinned = await compile(
            new Map([
                [
                    'server/services/Stream.ts',
                    'export default s=>({count:(s.count??0)+1,public:{count:-1}})'
                ],
                ['server/index.ts', 'export default (s,e)=>({public:e.services.Stream??null})']
            ]),
            { sdk: 1, schedules: {}, services }
        );
        const oldArtifact = await repository(collections.workspace, null, String(project)).put(
            Buffer.from(JSON.stringify(pinned))
        );
        await collections.workspace.releases.insertOne({
            _id: String(old),
            stage: 'main',
            source: 'previous',
            artifact: oldArtifact,
            project: String(project),
            tasks: [],
            services,
            backend: true,
            approvedBy: 'fixture',
            created: new Date()
        });
        await fixtureDb.collection('walls').insertOne({
            _version: 2,
            wallId: 'stage',
            boundSource: 'gallery',
            boundCommitId: String(old),
            boundProjectId: String(project)
        });
        const wall = async () =>
            JSON.parse(
                (await collections.workspace.runs.findOne({ _id: String(old) + ':backend:stage' }))
                    ?.state ?? 'null'
            )?.public;
        await wait(
            async () => (await wall())?.count >= 3,
            'Pinned wall did not hydrate from active service'
        );
        const beforeSwitch = (await row())!;
        assert.equal(beforeSwitch.source, 'abc');
        const switching = links.get(beforeSwitch.workerNode!);
        switching?.cut();
        try {
            await dbCol.projects.setStagePublishedCommit(
                String(project),
                'main',
                String(old),
                String(commit)
            );
            await wait(async () => (await wall())?.count === -1, 'Release did not switch');
            if (switching) {
                const after = (await row())!;
                assert.notEqual(after.owner, beforeSwitch.owner);
                assert.equal(after.source, 'previous');
                assert.equal(after.release, String(old));
            }
        } finally {
            switching?.heal();
        }
        if (switching) {
            await wait(
                () =>
                    cluster
                        .status()
                        .members.some(
                            (m) =>
                                m.node === beforeSwitch.workerNode &&
                                m.connected &&
                                m.seen > Date.now() - 1000
                        ),
                'Publisher did not rejoin'
            );
            assert.equal((await row())!.source, 'previous');
            console.log('PASS publication while the old owner cannot reach MongoDB');
        }
        await dbCol.projects.setStagePublishedCommit(
            String(project),
            'main',
            String(commit),
            String(old)
        );
        await wait(async () => (await wall())?.count >= 1, 'Rollback did not switch source');
        console.log('PASS pinned wall, single active VFS source, publication and rollback');
        const result = await routing.route(
            {
                project: String(project),
                artifact,
                name: 'Double',
                wall: 'test',
                args: [21, null, {}]
            },
            async () => {
                throw Error('Unexpected local execution');
            }
        );
        assert.equal(result, 42);
        await wait(() => !!routing.standby(id, String(commit)), 'No fresh standby acknowledgement');
        const original = (await row())!;
        assert(original.history?.length);
        assert(original.history.length <= 60);
        assert.equal(original.completedGeneration, original.generation);
        const first = workers.get(original.workerNode!)!;
        // A suspended owner loses peer connectivity and renewal. The partition case
        // keeps the process running with only its own database path unavailable.
        const election = process.env.TEST_WORKSPACE_ELECTION === '1';
        const adminDb = db.client.db('admin');
        let priorPrimary = '';
        if (election) {
            const status = await adminDb.command({ replSetGetStatus: 1 });
            assert.equal(status.set, 'vizzyCompare');
            assert.deepEqual(
                status.members.map((m: { name: string }) => m.name).sort(),
                [29479, 29480, 29481].map((p) => '127.0.0.1:' + p)
            );
            assert.equal(status.members.filter((m: { state: number }) => m.state === 2).length, 2);
            priorPrimary = (await adminDb.command({ hello: 1 })).primary;
        }
        const link = links.get(original.workerNode!);
        if (link) link.cut();
        else first.kill('SIGSTOP');
        const start = Date.now();
        try {
            if (election) {
                await adminDb
                    .command({ replSetStepDown: 20, secondaryCatchUpPeriodSecs: 5 })
                    .catch(() => {});
                await wait(
                    async () => {
                        const current = await adminDb.command({ hello: 1 }).catch(() => null);
                        return !!current?.primary && current.primary !== priorPrimary;
                    },
                    'No new MongoDB primary',
                    30000
                );
                console.log('PASS MongoDB election while the service owner was suspended');
            }
            await wait(async () => {
                const r = await row();
                return !!r && r.owner !== original.owner && r.sequence! > original.sequence!;
            }, 'No takeover on partition');
        } finally {
            if (link) link.heal();
            else first.kill('SIGCONT');
        }
        const successor = (await row())!;
        const elapsed = Date.now() - start;
        await wait(
            () => routing.candidates(id).length === 2 && sequence > successor.sequence! + 2,
            'No peer rejoin'
        );
        assert.equal(first.exitCode, null);
        assert.equal((await row())!.owner, successor.owner);
        assert.equal(JSON.parse(successor.state!).count, successor.sequence);
        console.log(
            'PASS off-wall service, peer RPC, takeover and rejoin',
            link ? 'MongoDB partition' : 'suspended owner',
            elapsed,
            'ms'
        );
        const draining = workers.get(successor.workerNode!)!;
        const since = Date.now();
        draining.kill('SIGUSR2');
        await wait(async () => {
            const r = await row();
            return !!r && r.owner !== successor.owner && r.sequence! > successor.sequence!;
        }, 'No handover');
        const active = (await row())!;
        assert.equal(JSON.parse(active.state!).count, active.sequence);
        console.log('PASS planned drain', Date.now() - since, 'ms');
        draining.kill('SIGTERM');
        await wait(async () => draining.exitCode !== null, 'Drained owner did not terminate');
        assert.equal(await draining.exited, 0);
        await wait(async () => {
            const r = await row();
            return r?.owner === active.owner && r.sequence! > active.sequence!;
        }, 'Service stalled after retiring previous owner');
        console.log('PASS graceful owner termination with continued delivery');
        const cycles = Number(process.env.VIZZY_COLD_CYCLES ?? 1);
        assert(Number.isInteger(cycles) && cycles >= 1 && cycles <= 50);
        let cold = active;
        let replacement = workers.get(active.workerNode!)!;
        for (let i = 0; i < cycles; i++) {
            const previous = cold;
            replacement.kill('SIGKILL');
            await replacement.exited;
            const node = 'cold-' + i;
            const start = performance.now();
            replacement = spawn(node);
            const timings: Record<string, number> = {};
            try {
                await wait(async () => {
                    assert.equal(replacement.exitCode, null, 'Replacement exited');
                    const r = await row();
                    const elapsed = Math.round(performance.now() - start);
                    if (cluster.status().members.some((m) => m.node === node))
                        timings.member ??= elapsed;
                    if (routing.candidates(id).some((m) => m.node === node))
                        timings.capacity ??= elapsed;
                    if (r?.workerNode === node) timings.claim ??= elapsed;
                    return r?.workerNode === node && r.sequence! > previous.sequence!;
                }, 'Cold recovery failed');
            } finally {
                const r = await row();
                console.log(
                    'Cold recovery',
                    JSON.stringify({
                        node,
                        ...timings,
                        elapsed: Math.round(performance.now() - start),
                        exit: replacement.exitCode,
                        worker: r?.workerNode,
                        sequence: r?.sequence,
                        lease: r?.until,
                        error: r?.lastFailure,
                        candidates: routing.candidates(id).map((m) => [m.node, m.free])
                    })
                );
            }
            cold = (await row())!;
            assert.equal(JSON.parse(cold.state!).count, cold.sequence);
            assert(cold.generation! > previous.generation!);
        }
        const { deployment, serviceControl } = await import('../src/server/workspace/deployment');
        const control = (
            action: 'pause' | 'resume' | 'restart',
            version: string | null,
            requestId = randomUUID()
        ) =>
            collections.workspace.client.withSession((session) =>
                session.withTransaction(async () => {
                    assert(
                        await dbCol.projects.taskStage(
                            String(project),
                            'main',
                            String(commit),
                            false,
                            session,
                            true
                        )
                    );
                    return serviceControl(
                        collections.workspace.runs,
                        String(project),
                        { action, version, name: 'Stream', release: String(commit), requestId },
                        session
                    );
                })
            );
        const request = randomUUID();
        const { workspaceRequest } = await import('../src/server/workspace/api');
        const command = (user: Record<string, unknown>, release = String(commit)) =>
            workspaceRequest(
                new Request(
                    'http://localhost/api/projects/' + project + '/workspace/runtime/services',
                    {
                        method: 'POST',
                        headers: { 'x-vizzy-workspace': '1', 'content-type': 'application/json' },
                        body: JSON.stringify({
                            release,
                            name: 'Stream',
                            requestId: request,
                            action: 'pause',
                            version: null
                        })
                    }
                ),
                { authContext: { user } },
                String(project),
                'runtime/services'
            );
        const admin = { role: 'admin', email: 'admin@example.test' };
        assert.equal((await command({ ...admin, impersonatedBy: 'fixture' })).status, 403);
        assert.equal((await command(admin, String(old))).status, 409);
        assert.equal((await command(admin)).status, 202);
        assert.equal((await command(admin)).status, 200);
        assert.equal(
            await fixtureDb
                .collection('audits')
                .countDocuments({ action: 'workspace.runtime.services', outcome: 'success' }),
            1
        );
        const paused = (await row())!;
        assert.equal(await control('pause', null, request), false);
        await collections.workspace.runs.insertMany(
            Array.from({ length: 55 }, (_, i) => ({
                _id: 'old-' + i,
                project: String(project),
                claimed: new Date(),
                attempt: '',
                owner: '',
                due: new Date(0),
                until: new Date(0)
            }))
        );
        const report = await deployment(String(project), 'run');
        assert.equal(report.services[0].status, 'Paused');
        assert.equal(report.walls[0].commit, String(old));
        assert(!report.recent.some((r) => r.id === id));
        replacement.kill('SIGKILL');
        await replacement.exited;
        spawn('d');
        await Bun.sleep(3000);
        assert.equal((await row())!.sequence, paused.sequence);
        await assert.rejects(control('resume', null));
        assert(await control('resume', paused.controlVersion!));
        await wait(async () => ((await row())?.sequence ?? 0) > paused.sequence!, 'Resume failed');
        const running = (await row())!;
        const retry = randomUUID();
        assert(await control('restart', running.controlVersion!, retry));
        assert.equal(await control('restart', running.controlVersion!, retry), false);
        await wait(
            async () => ((await row())?.generation ?? 0) > running.generation!,
            'Restart failed'
        );
        const restarted = (await row())!;
        assert.equal(JSON.parse(restarted.state!).count, restarted.sequence);
        console.log('PASS service pause across failure, history, replay and restart');
        await dbCol.projects.setStagePublishedCommit(String(project), 'main', null, String(commit));
        await Bun.sleep(2500);
        const disabled = (await row())!;
        await Bun.sleep(1000);
        assert.equal((await row())!.sequence, disabled.sequence);
        console.log('PASS killed owner, cold recovery and unpublish');
    } finally {
        for (const child of workers.values()) if (child.exitCode === null) child.kill('SIGKILL');
        await Promise.all([...workers.values()].map((c) => c.exited));
        for (const link of links.values()) link.close();
        await cluster.stop();
        await db.dropDatabase();
        await db.client.close();
    }
}
