import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';

import type { Peer } from 'crossws';

import type { PeerEntry } from '~/lib/busState.state';

import { openMesh } from './mesh';
import {
    localWallPresence,
    mergeWallPresence,
    pingWalls,
    reportingPeers,
    WALL_ID_LENGTH,
    WALL_PRESENCE_WALLS,
    wallVacant,
    type WallPresence
} from './presence';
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
        const peersOf = (i: number, registry = members) =>
            reportingPeers(ids[i], registry, nodes[i].peers, false);
        for (let i = 0; i < 200; i++) {
            nodes.forEach((n, j) => n.sync(members, reports[j]));
            if (nodes.every((_, j) => peersOf(j).complete)) break;
            await Bun.sleep(10);
        }
        // Each gateway sees the whole wall: its own screens and the other gateway's.
        for (const [i, local] of [gatewayA, gatewayB].entries()) {
            const { reports: remote, complete } = peersOf(i);
            const lobby = mergeWallPresence('lobby', local, remote, complete);
            expect(lobby.screens.map((s) => s.deviceId).sort()).toEqual(['a0', 'a1', 'b2', 'b3']);
            expect(lobby.screens.find((s) => s.deviceId === 'b3')).toEqual({
                col: 3,
                row: 0,
                deviceId: 'b3'
            });
            expect(lobby.controllers).toBe(1);
            expect(lobby.complete).toBe(true);
            expect(mergeWallPresence('atrium', local, remote, complete).screens.length).toBe(1);
        }

        // A registered peer that never reports (crashed, an old boot) and a protocol-5 peer this
        // gateway does not link to: the healthy peer's screens still count, marked partial.
        const silent: Member = { ...members[0], _id: randomUUID(), node: 'silent' };
        const older: Member = { ...members[0], _id: randomUUID(), node: 'older', protocol: 5 };
        for (const [i, local] of [gatewayA, gatewayB].entries()) {
            for (const absent of [silent, older]) {
                const { reports: remote, complete } = peersOf(i, [...members, absent]);
                expect(complete).toBe(false);
                const lobby = mergeWallPresence('lobby', local, remote, complete);
                expect(lobby.screens.map((s) => s.deviceId).sort()).toEqual([
                    'a0',
                    'a1',
                    'b2',
                    'b3'
                ]);
                expect(lobby.complete).toBe(false);
            }
        }
    } finally {
        await Promise.all(nodes.map((n) => n.close()));
    }
});

test('partial counts never make a wall vacant, so its binding is not released', () => {
    expect(wallVacant({ screens: [], complete: false })).toBe(false);
    expect(wallVacant({ screens: [{}], complete: true })).toBe(false);
    expect(wallVacant({ screens: [], complete: true })).toBe(true);
    // A stale registry is partial even when every link has reported.
    const links = new Map([['b', { presence: {}, walls: new Map<string, WallPresence>() }]]);
    const registry = [{ _id: 'a' }, { _id: 'b' }];
    expect(reportingPeers('a', registry, links, false).complete).toBe(true);
    expect(reportingPeers('a', registry, links, true).complete).toBe(false);
});

test('a peer that has not reported yet leaves the counts marked incomplete', () => {
    const local = new Map<string, WallPresence>([
        ['lobby', { screens: [{ col: 0, row: 0, deviceId: null }], controllers: 0 }]
    ]);
    expect(mergeWallPresence('lobby', local, [], false)).toEqual({
        screens: [{ col: 0, row: 0, deviceId: null }],
        controllers: 0,
        complete: false
    });
    expect(mergeWallPresence('elsewhere', local, [], true).screens).toEqual([]);
});

test('more walls than one ping carries are reported in part, keeping the link', async () => {
    const one: WallPresence = { screens: [{ col: 0, row: 0, deviceId: null }], controllers: 0 };
    const many = new Map<string, WallPresence>(
        Array.from({ length: WALL_PRESENCE_WALLS + 1 }, (_, i) => [
            'wall-' + String(i).padStart(5, '0'),
            one
        ])
    );
    many.set('x'.repeat(WALL_ID_LENGTH + 1), one);
    const ping = pingWalls(many);
    expect(ping.walls.length).toBe(WALL_PRESENCE_WALLS);
    expect(ping.truncated).toBe(true);
    expect(ping.walls.every(([id]) => id.length <= WALL_ID_LENGTH)).toBe(true);
    expect(pingWalls(new Map([['lobby', one]]))).toEqual({
        walls: [['lobby', one]],
        truncated: false
    });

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
        const reports = [many, new Map<string, WallPresence>()];
        const peers = () => reportingPeers(ids[1], members, nodes[1].peers, false);
        for (let i = 0; i < 200 && !peers().reports[0]?.walls.size; i++) {
            nodes.forEach((n, j) => n.sync(members, reports[j]));
            await Bun.sleep(10);
        }
        // The oversize report arrives cut to the schema's bound and marks the counts partial.
        const { reports: received, complete } = peers();
        expect(received[0].walls.size).toBe(WALL_PRESENCE_WALLS);
        expect(complete).toBe(false);
    } finally {
        await Promise.all(nodes.map((n) => n.close()));
    }
});
