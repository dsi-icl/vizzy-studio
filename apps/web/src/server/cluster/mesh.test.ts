import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';

import { openMesh } from './mesh';
import type { Member } from './registry';

async function pair(shared = true) {
    const events: string[] = [];
    const ids = [randomUUID(), randomUUID()].sort();
    const key = randomUUID();
    const nodes = await Promise.all(
        ids.map((boot, i) =>
            openMesh({
                boot,
                host: '127.0.0.1',
                port: 0,
                timeout: 1000,
                secret: i === 0 || shared ? key : randomUUID(),
                changed: (id) => events.push(i + ':' + id)
            })
        )
    );
    const members: Member[] = nodes.map(({ port }, i) => ({
        _id: ids[i],
        node: String(i),
        protocol: 1,
        endpoint: 'ws://127.0.0.1:' + port,
        seen: new Date(),
        expires: new Date(Date.now() + 5000)
    }));
    return {
        nodes,
        members,
        events,
        close: async () => {
            await Promise.all(nodes.map((n) => n.close()));
        }
    };
}

test('a single bidirectional peer link delivers events and drops departed members', async () => {
    const { nodes, members, events, close } = await pair();
    try {
        for (const n of [...nodes].reverse()) n.sync(members, new Map());
        for (let i = 0; i < 100 && nodes.some((n) => !n.peers.size); i++) await Bun.sleep(10);
        for (const n of nodes) expect(n.peers.size).toBe(1);
        nodes[0].changed('a');
        nodes[1].changed('b');
        for (let i = 0; i < 100 && events.length < 2; i++) await Bun.sleep(10);
        expect(events.sort()).toEqual(['0:b', '1:a']);
        nodes[0].sync([members[0]], new Map());
        expect(nodes[0].peers.size).toBe(0);
    } finally {
        await close();
    }
});
test('members with different deployment keys cannot exchange events', async () => {
    const { nodes, members, events, close } = await pair(false);
    try {
        for (const n of [...nodes].reverse()) n.sync(members, new Map());
        await Bun.sleep(150);
        for (const n of nodes) expect(n.peers.size).toBe(0);
        nodes[0].changed('a');
        expect(events).toEqual([]);
    } finally {
        await close();
    }
});
