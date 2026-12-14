/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { MongoClient } from 'mongodb';

import { feedBroker, transaction } from '../src/server/workspace/feed';
import { publicSnapshot, type Run } from '../src/server/workspace/runs';

const uri = process.env.VIZZY_TEST_MONGO;
if (!uri) throw Error('Set VIZZY_TEST_MONGO to a disposable replica set');
const client = await MongoClient.connect(uri);
const fixture = client.db('vizzy_feed_test_' + randomUUID().replaceAll('-', ''));
const runs = fixture.collection<Run>('workspaceRuns');
let enabled = false;
const open = () => {
    const socket = {
        readyState: 1,
        close() {
            Object.assign(socket, { readyState: 3 });
        },
        send(text: string) {
            assert.equal(JSON.parse(text).op, 'unconfirmed_sub');
        }
    } as unknown as WebSocket;
    sockets.push(socket);
    return socket;
};
const sockets: WebSocket[] = [];
let owner = -1;
const brokers = [0, 1].map((i) =>
    feedBroker(
        runs,
        async () => enabled,
        () => {
            owner = i;
            return open();
        }
    )
);
const project = randomUUID();
try {
    const id = 'release:backend:wall';
    await runs.insertOne({
        _id: id,
        owner: 'test',
        attempt: 'test',
        due: new Date(),
        until: new Date(Date.now() + 60000),
        state: JSON.stringify({ private: true, public: { count: 4 } })
    });
    assert.deepEqual(await publicSnapshot(runs, 'release', 'wall'), { count: 4 });
    await runs.updateOne({ _id: id }, { $set: { until: new Date(0) } });
    assert.equal(await publicSnapshot(runs, 'release', 'wall'), null);
    const read = () => Promise.all(brokers.map((b) => b.sample(project)));
    await read();
    assert.equal(sockets.length, 0);
    enabled = true;
    await read();
    assert.equal(sockets.length, 1);
    const socket = sockets[0];
    socket.onopen?.(new Event('open'));
    const data = JSON.stringify({
        op: 'utx',
        x: { hash: 'a'.repeat(64), time: 15, out: [{ value: 2 }, { value: 3 }] }
    });
    assert.equal(transaction('garbage'), undefined);
    for (let i = 0; i < 2; i++) socket.onmessage?.(new MessageEvent('message', { data }));
    await read();
    for (const value of await read()) {
        assert.equal(value?.transactions.length, 1);
        assert.equal(value?.transactions[0].satoshis, 5);
    }
    // Simulate the old worker resuming after lease loss with an unsaved local event.
    socket.onmessage?.(
        new MessageEvent('message', { data: data.replace('a'.repeat(64), 'b'.repeat(64)) })
    );
    await runs.updateOne({ _id: 'bitcoin:' + project }, { $set: { until: new Date(0) } });
    assert.equal((await brokers[owner].sample(project))?.transactions.length, 1);
    assert.equal(socket.readyState, 3);
    assert.equal(sockets.length, 2);
    brokers[owner].stop();
    await runs.updateOne({ _id: 'bitcoin:' + project }, { $set: { until: new Date(0) } });
    await read();
    assert.equal(sockets.length, 3);
    assert.equal(socket.readyState, 3);
    assert.equal((await read())[owner]?.transactions.length, 1);
    enabled = false;
    await read();
    assert.equal(sockets[2].readyState, 3);
    console.log(
        'PASS project consent, competing owners, deduplication, checkpoint recovery and revocation'
    );
    if (process.argv.includes('--live')) {
        const live = feedBroker(runs, async () => true);
        const id = randomUUID();
        try {
            const until = performance.now() + 30000;
            let count = 0;
            while (performance.now() < until) {
                const snapshot = await live.sample(id);
                if (snapshot?.transactions.length) {
                    count = snapshot.transactions.length;
                    assert.equal(new Set(snapshot.transactions.map((tx) => tx.hash)).size, count);
                    assert.ok(count <= 64);
                    break;
                }
                await Bun.sleep(1000);
            }
            assert.ok(count, 'No validated transactions received in 30 seconds');
            console.log('PASS live Bitcoin feed', count, 'validated transactions');
        } finally {
            live.stop();
        }
    }
} finally {
    brokers.forEach((b) => b.stop());
    await fixture.dropDatabase();
    await client.close();
}
