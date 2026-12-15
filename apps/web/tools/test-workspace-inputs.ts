/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';

import { MongoClient } from 'mongodb';

import { librarySuggestions } from '../src/lib/librarySuggestions';
import { feedBroker } from '../src/server/workspace/feed';
import { type Run } from '../src/server/workspace/runs';

assert.deepEqual(
    librarySuggestions(
        [
            'scene__meta.bin',
            'scene__geometry.bin',
            'scene__geometry.png',
            'scene__existing.dat',
            'unrelated.jpg',
            '__bad.bin',
            'foo____bar.bin'
        ].map((name, i) => ({ name, id: String(i) })),
        { 'library/scene/existing': '123' }
    ),
    [['library/scene/meta', '0']]
);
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
            assert.equal(text, 'start');
        }
    } as unknown as WebSocket;
    sockets.push(socket);
    return socket;
};
const sockets: WebSocket[] = [];

const bindings = [
    { name: 'ticker', url: 'wss://example.invalid', subscribe: 'start', digest: 'fixture' }
];
const brokers = [0, 1].map(() => feedBroker(runs, async () => (enabled ? bindings : []), open));
const [a, b] = brokers;
const send = (s: WebSocket, data: string) => s.onmessage?.(new MessageEvent('message', { data }));
try {
    assert.deepEqual(await a.sample('one'), {});
    assert.equal(sockets.length, 0);
    enabled = true;
    await a.sample('one');
    await b.sample('one');
    assert.equal(sockets.length, 1);
    const first = sockets[0];
    first.onopen?.(new Event('open'));
    send(first, '{');
    send(first, JSON.stringify('a'.repeat(17000)));
    assert.equal((await a.sample('one')).ticker?.messages.length, 0);
    send(first, '{"value":3}');
    send(first, '[1,2]');
    const saved = (await a.sample('one')).ticker!;
    assert.deepEqual(
        saved.messages.map((m) => m.data),
        [[1, 2], { value: 3 }]
    );
    assert.deepEqual((await b.sample('one')).ticker, saved);
    await b.sample('two');
    assert.equal(sockets.length, 2);
    send(first, '42');
    await runs.updateOne({ _id: 'input:one:ticker:fixture' }, { $set: { until: new Date(0) } });
    assert.deepEqual((await b.sample('one')).ticker, saved);
    send(first, '77');
    await a.sample('one');
    assert.equal(first.readyState, 3);
    assert.deepEqual((await b.sample('one')).ticker, saved);
    for (let i = 0; i < 80; i++) send(sockets[2], String(i));
    assert.equal((await b.sample('one')).ticker?.messages.length, 64);
    for (let i = 0; i < 4; i++) send(sockets[2], JSON.stringify('x'.repeat(12000)));
    assert.equal((await b.sample('one')).ticker?.messages.length, 2);
    bindings.push({ ...bindings[0], name: 'other', digest: 'another' });
    await b.sample('one');
    assert.equal(sockets.length, 4);
    send(sockets[3], '{"reading":8}');
    const together = await b.sample('one');
    assert.deepEqual(together.other?.messages[0].data, { reading: 8 });
    assert.equal(together.ticker?.messages.length, 2);
    bindings.pop();
    await b.sample('one');
    assert.equal(sockets[3].readyState, 3);
    assert.equal(sockets[2].readyState, 1);
    enabled = false;
    assert.deepEqual(await b.sample('one'), {});
    assert.equal(sockets[2].readyState, 3);
    b.prune(new Set());
    assert.equal(sockets[1].readyState, 3);
    let clock = 0;
    const retry = feedBroker(
        runs,
        async () => bindings,
        open,
        () => clock
    );
    try {
        await retry.sample('retry');
        const original = sockets.at(-1)!;
        send(original, '123');
        original.close();
        await retry.sample('retry');
        clock = 1999;
        await retry.sample('retry');
        assert.equal(sockets.at(-1), original);
        clock++;
        assert.equal((await retry.sample('retry')).ticker?.messages[0].data, 123);
        const second = sockets.at(-1)!;
        assert.notEqual(second, original);
        send(original, '321');
        second.close();
        await retry.sample('retry');
        clock += 3999;
        await retry.sample('retry');
        assert.equal(sockets.at(-1), second);
        clock++;
        await retry.sample('retry');
        assert.notEqual(sockets.at(-1), second);
        const third = sockets.at(-1)!;
        send(third, '456');
        assert.equal((await retry.sample('retry')).ticker?.messages[0].sequence, 2);
        third.close();
        await retry.sample('retry');
        clock += 2000;
        await retry.sample('retry');
        assert.notEqual(sockets.at(-1), third);
        const hanging = sockets.at(-1)!;
        Object.assign(hanging, { readyState: 0 });
        clock += 15000;
        await retry.sample('retry');
        assert.equal(hanging.readyState, 3);
        clock += 4000;
        assert.equal((await retry.sample('retry')).ticker?.messages[0].data, 456);
        assert.notEqual(sockets.at(-1), hanging);
    } finally {
        retry.stop();
    }
    console.log(
        'PASS named inputs, bounds, reconnect backoff, handshake timeout, competing owners, recovery, stale callbacks, revocation and independent projects'
    );
} finally {
    brokers.forEach((b) => b.stop());
    await fixture.dropDatabase();
    await client.close();
}
