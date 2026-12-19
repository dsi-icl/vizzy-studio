// Run with Bun against a disposable replica set. Each run uses a fresh database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { MongoClient } from 'mongodb';

import { clusterRegistry, type Member, type WallMonitor } from '../src/server/cluster/registry';
import { startCluster } from '../src/server/cluster/runtime';

const uri = process.env.VIZZY_TEST_MONGO;
if (!uri) throw Error('Set VIZZY_TEST_MONGO to a test replica set URI');
const mongo = await MongoClient.connect(uri, { serverSelectionTimeoutMS: 4000 });
const database = process.argv[2]
    ? process.argv[3]
    : 'vizzy_test_' + randomUUID().replaceAll('-', '');
assert(database && /^vizzy_test_[0-9a-f]{32}$/.test(database));
const testDb = mongo.db(database);
const db = {
    members: testDb.collection<Member>('vizzyClusterMembers'),
    monitors: testDb.collection<WallMonitor>('vizzyWallMonitors')
};
type Status = ReturnType<Awaited<ReturnType<typeof startCluster>>['status']>;
type Report = { status: Status; received: string[] };

async function child(node: string) {
    const received: string[] = [];
    const cluster = await startCluster({
        db,
        node,
        secret: process.env.VIZZY_CLUSTER_SECRET!,
        host: '127.0.0.1',
        advertise: '127.0.0.1',
        port: 0,
        interval: 250,
        walls: () =>
            new Map(
                (
                    [
                        ['north', 14],
                        ['south', 18],
                        ['signage', 3]
                    ] as const
                ).map(([wall, n]) => [
                    wall,
                    {
                        screens: Array.from({ length: n }, (_, col) => ({
                            col,
                            row: 0,
                            deviceId: null
                        })),
                        controllers: 0
                    }
                ])
            ),
        changed: (project) => received.push(project!)
    });
    process.on('message', (message: string) => {
        if (message === 'stop')
            void cluster
                .stop()
                .then(() => mongo.close())
                .then(() => process.exit(0));
        else if (message === 'drain') cluster.drain();
        else cluster.changed(message);
    });
    process.on('disconnect', () => process.exit(0));
    setInterval(() => process.send?.({ status: cluster.status(), received }), 100);
}

async function parent() {
    const secret = randomUUID();
    const reports = new Map<string, Report>();
    function spawn(node: string) {
        return Bun.spawn([process.execPath, import.meta.path, node, database], {
            env: { ...process.env, VIZZY_CLUSTER_SECRET: secret },
            ipc(message: Report) {
                reports.set(node, message);
            }
        });
    }
    const children = new Map<string, ReturnType<typeof spawn>>();
    async function waitFor(test: () => boolean) {
        const deadline = Date.now() + 15000;
        while (!test()) {
            if (Date.now() > deadline)
                throw Error('Cluster did not converge: ' + JSON.stringify([...reports]));
            await Bun.sleep(100);
        }
    }
    function ready() {
        return (
            reports.size === children.size &&
            [...reports.values()].every(
                ({ status }) =>
                    status.readiness === 'ready' &&
                    !status.stale &&
                    status.members.length === children.size &&
                    status.members.every((m) => m.connected) &&
                    status.monitors.length === 3 &&
                    status.monitors.reduce((n, m) => n + m.screens, 0) === 35 * children.size
            )
        );
    }
    try {
        for (const node of ['a', 'b', 'c']) children.set(node, spawn(node));
        await waitFor(ready);
        console.log('Three gateways discovered, 105 simulated screens across three walls');
        children.get('a')!.send('project-1');
        await waitFor(() => ['b', 'c'].every((n) => reports.get(n)?.received.length === 1));
        assert.deepEqual(reports.get('a')?.received, []);
        for (const n of ['b', 'c']) assert.deepEqual(reports.get(n)?.received, ['project-1']);
        console.log('Gallery invalidation reached both peers without echo');
        const monitor = reports.get('a')!.status.monitors[0]!;
        const lost = [...reports].find(([, r]) => r.status.boot === monitor.owner)![0];
        const victim = children.get(lost)!;
        victim.kill(9);
        await victim.exited;
        children.delete(lost);
        reports.delete(lost);
        await waitFor(
            () =>
                ready() &&
                [...reports.values()].every((r) =>
                    r.status.monitors.some(
                        (m) =>
                            m.wall === monitor.wall &&
                            m.epoch > monitor.epoch &&
                            m.owner !== monitor.owner
                    )
                )
        );
        assert.equal(
            await clusterRegistry(db, 1250).publish(
                monitor.wall,
                monitor.owner,
                monitor.epoch,
                999
            ),
            false
        );
        console.log('Owner terminated, 70 screens remain, takeover fenced the previous owner');
        children.set(lost, spawn(lost));
        await waitFor(ready);
        assert.notEqual(reports.get(lost)?.status.boot, monitor.owner);
        console.log('Restarted gateway rejoined with a new boot ID');
        await clusterRegistry(db, 30000)
            .heartbeat({
                _id: randomUUID(),
                node: 'future',
                protocol: 6,
                endpoint: 'ws://127.0.0.1:1/'
            })
            .then(async (members) => {
                const future = members.find((m) => m.node === 'future')!;
                await waitFor(() =>
                    [...reports.values()].every(
                        ({ status }) =>
                            status.readiness === 'incompatible' &&
                            status.members.some(
                                (m) => m.boot === future._id && !m.compatible && !m.connected
                            )
                    )
                );
                await db.members.deleteOne({ _id: future._id });
            });
        await waitFor(ready);
        children.get('a')!.send('drain');
        await waitFor(
            () =>
                reports.get('a')?.status.readiness === 'draining' &&
                ['b', 'c'].every(
                    (n) =>
                        reports.get(n)?.status.readiness === 'ready' &&
                        reports
                            .get(n)
                            ?.status.members.some(
                                (m) => m.node === 'a' && m.draining && m.connected
                            )
                )
        );
        console.log(
            'Incompatible peer blocked admission, rollback restored readiness, drain kept links alive'
        );
    } finally {
        for (const worker of children.values()) if (worker.exitCode === null) worker.send('stop');
        await Promise.all(
            [...children.values()].map(async (worker) => {
                const timer = setTimeout(() => worker.kill(9), 3000);
                await worker.exited;
                clearTimeout(timer);
            })
        );
        await testDb.dropDatabase();
        await mongo.close();
    }
}

if (process.argv[2]) await child(process.argv[2]);
else await parent();
