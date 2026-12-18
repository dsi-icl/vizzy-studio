import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';

import type { Peer } from 'crossws';

import type { PeerEntry } from '~/lib/busState.state';

import { openMesh } from './mesh';
import { localWallPresence, mergeWallPresence, type WallPresence } from './presence';
import type { Member } from './registry';

function screen(wallId: string, col: number, row: number, device: string): PeerEntry {
    return {
        peer: { id: randomUUID() } as Peer,
        meta: {
            specimen: 'wall',
            wallId,
            col,
            row,
            authContext: { device: { kind: 'wall', id: device } }
        } as PeerEntry['meta']
    };
}
const controller = (wallId: string) =>
    ({ peer: { id: randomUUID() } as Peer, meta: { specimen: 'controller', wallId } }) as PeerEntry;

test('the wall page and Run counts see screens and controllers on every gateway', async () => {
    // Two gateways share one wall: two screens and a controller on A, two screens on B.
    const gatewayA = localWallPresence(
        new Map([['lobby', new Set([screen('lobby', 0, 0, 'a0'), screen('lobby', 1, 0, 'a1')])]]),
        new Map([['lobby', new Set([controller('lobby')])]])
    );
    const gatewayB = localWallPresence(
        new Map([
            ['lobby', new Set([screen('lobby', 2, 0, 'b2'), screen('lobby', 3, 0, 'b3')])],
            ['atrium', new Set([screen('atrium', 0, 0, 'c0')])]
        ]),
        new Map()
    );
    const ids = [randomUUID(), randomUUID()].sort();
    const secret = randomUUID();
    const nodes = await Promise.all(
        ids.map((boot) =>
            openMesh({ boot, secret, host: '127.0.0.1', port: 0, timeout: 1000, changed() {} })
        )
    );
    try {
        const members: Member[] = nodes.map(({ port }, i) => ({
            _id: ids[i],
            node: String(i),
            protocol: 6,
            endpoint: 'ws://127.0.0.1:' + port,
            seen: new Date(),
            expires: new Date(Date.now() + 5000)
        }));
        const reports = [gatewayA, gatewayB];
        const remote = (i: number) => [...nodes[i].peers.values()].map((l) => ({ walls: l.walls }));
        for (let i = 0; i < 200; i++) {
            nodes.forEach((n, j) => n.sync(members, reports[j]));
            if (nodes.every((n, j) => remote(j)[0]?.walls.size)) break;
            await Bun.sleep(10);
        }
        // Each gateway sees the whole wall: its own screens and the other gateway's.
        for (const [i, local] of [gatewayA, gatewayB].entries()) {
            const lobby = mergeWallPresence('lobby', local, remote(i));
            expect(lobby.screens.map((s) => s.deviceId).sort()).toEqual(['a0', 'a1', 'b2', 'b3']);
            expect(lobby.screens.find((s) => s.deviceId === 'b3')).toEqual({
                col: 3,
                row: 0,
                deviceId: 'b3'
            });
            expect(lobby.controllers).toBe(1);
            expect(lobby.complete).toBe(true);
            expect(mergeWallPresence('atrium', local, remote(i)).screens.length).toBe(1);
        }
    } finally {
        await Promise.all(nodes.map((n) => n.close()));
    }
});

test('a peer that has not reported yet leaves the counts marked incomplete', () => {
    const local = new Map<string, WallPresence>([
        ['lobby', { screens: [{ col: 0, row: 0, deviceId: null }], controllers: 0 }]
    ]);
    expect(mergeWallPresence('lobby', local, null)).toEqual({
        screens: [{ col: 0, row: 0, deviceId: null }],
        controllers: 0,
        complete: false
    });
    expect(mergeWallPresence('elsewhere', local, []).screens).toEqual([]);
});
