import { expect, test } from 'bun:test';

import { MongoClient } from 'mongodb';

import {
    EDITING_HOLDS,
    editingHeld,
    holdEditing,
    type EditingHold
} from '../../src/server/cluster/editingHold';
import {
    CLUSTER_MEMBERS,
    clusterRegistry,
    type GatewayMetrics,
    type Member
} from '../../src/server/cluster/registry';

const uri = process.env.VIZZY_TEST_MONGO;

// A database of its own, with one gateway heartbeating every 50 ms as the runtime does.
async function withGateway(
    editors: () => number | null,
    run: (db: {
        members: import('mongodb').Collection<Member>;
        holds: import('mongodb').Collection<EditingHold>;
    }) => Promise<void>
) {
    const client = await MongoClient.connect(uri!);
    const database = client.db('editing_hold_' + crypto.randomUUID().replaceAll('-', ''));
    const db = {
        members: database.collection<Member>(CLUSTER_MEMBERS),
        holds: database.collection<EditingHold>(EDITING_HOLDS)
    };
    const registry = clusterRegistry(
        { members: db.members, monitors: database.collection('vizzyWallMonitors') },
        5000
    );
    let beating = true;
    const beat = async () => {
        while (beating) {
            await registry.heartbeat({
                _id: 'boot',
                node: 'gateway-a',
                endpoint: 'ws://a',
                protocol: 6,
                metrics: { editors: editors() } as GatewayMetrics
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    };
    const heartbeats = beat();
    try {
        await run(db);
    } finally {
        beating = false;
        await heartbeats;
        await database.dropDatabase();
        await client.close();
    }
}

test.skipIf(!uri)(
    'a run holds editing only once every gateway reports no editor after the hold',
    async () => {
        let open = 0;
        await withGateway(
            () => open,
            async (db) => {
                expect(await editingHeld(db.holds)).toBe(false);
                const hold = await holdEditing(db, 'test-run');
                // New editor sessions see the hold, and a second run cannot take it.
                expect(await editingHeld(db.holds)).toBe(true);
                await expect(holdEditing(db, 'other-run')).rejects.toThrow(
                    'Editing is already held by test-run.'
                );
                await hold.release();
                expect(await editingHeld(db.holds)).toBe(false);
                open = 2;
                await expect(holdEditing(db, 'test-run')).rejects.toThrow(
                    'Editors are open: gateway-a (2).'
                );
                // A refused run releases its hold.
                expect(await editingHeld(db.holds)).toBe(false);
            }
        );
    },
    30_000
);

test.skipIf(!uri)(
    'a gateway that cannot count its editors, or stops reporting, refuses the run',
    async () => {
        await withGateway(
            () => null,
            async (db) => {
                await expect(holdEditing(db, 'test-run')).rejects.toThrow(
                    'gateway-a (cannot count its editors)'
                );
                expect(await editingHeld(db.holds)).toBe(false);
            }
        );
        await withGateway(
            () => 0,
            async (db) => {
                // A gateway that was live but sends no heartbeat after the hold.
                await db.members.insertOne({
                    _id: 'silent',
                    node: 'gateway-b',
                    endpoint: 'ws://b',
                    protocol: 6,
                    seen: new Date(Date.now() - 5000),
                    expires: new Date(Date.now() + 60_000)
                });
                await expect(holdEditing(db, 'test-run', { timeoutMs: 500 })).rejects.toThrow(
                    'No heartbeat since editing was held from gateway-b.'
                );
                expect(await editingHeld(db.holds)).toBe(false);
            }
        );
    },
    30_000
);

test('a hold that cannot be read counts as held', async () => {
    const failing = {
        findOne: async () => {
            throw Error('down');
        }
    };
    expect(await editingHeld(failing as never)).toBe(true);
});
