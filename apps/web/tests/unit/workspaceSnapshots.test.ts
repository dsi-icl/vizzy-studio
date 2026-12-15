import { expect, test } from 'bun:test';

import type { Collection } from 'mongodb';

import {
    controllersByWallId,
    wallBindings,
    wallBindingSources,
    scopedState,
    wallRevisions,
    type PeerEntry
} from '../../src/lib/busState.state';
import type { ScopeState } from '../../src/lib/types';
import {
    acceptSnapshot,
    clearSnapshot,
    followSnapshot,
    type Snapshot
} from '../../src/lib/workspaceSnapshots';
import { publishSnapshots } from '../../src/server/workspace/publicBus';
import type { Run } from '../../src/server/workspace/runs';

test('Only matching live controllers receive changed public projections and reconnect replay', async () => {
    const wall = 'test-snapshot',
        id = -7841,
        commit = 'published',
        project = 'slides';
    const received: string[] = [];
    const peer = (revision: number, expiresAt = Date.now() + 60000) =>
        ({
            meta: {
                specimen: 'controller',
                wallId: wall,
                authContext: { portal: { wallId: wall, revision, expiresAt } }
            },
            peer: { send: (payload: string) => received.push(payload) }
        }) as unknown as PeerEntry;
    const peers = new Set([peer(2), peer(1), peer(2, 1)]);
    const run = {
        _id: commit + ':backend:' + wall,
        project,
        sequence: 10,
        state: JSON.stringify({ public: { count: 2 }, internal: 'private' })
    };
    const runs = { find: () => ({ toArray: async () => [run] }) } as unknown as Collection<Run>;
    try {
        controllersByWallId.set(wall, peers);
        wallBindings.set(wall, id);
        wallBindingSources.set(wall, 'gallery');
        wallRevisions.set(wall, 2);
        scopedState.set(id, { projectId: project, commitId: commit } as ScopeState);
        await publishSnapshots(runs);
        run.sequence++;
        await publishSnapshots(runs);
        expect(received).toHaveLength(1);
        expect(JSON.parse(received[0])).toMatchObject({ value: { count: 2 }, sequence: 10 });
        expect(received[0]).not.toContain('private');
        peers.add(peer(2));
        await publishSnapshots(runs);
        expect(received).toHaveLength(2);
        run.state = '{"public":{"count":3}}';
        await publishSnapshots(runs);
        expect(received).toHaveLength(4);
        wallBindingSources.set(wall, 'live');
        peers.add(peer(2));
        await publishSnapshots(runs);
        expect(received).toHaveLength(4);
    } finally {
        controllersByWallId.delete(wall);
        wallBindings.delete(wall);
        wallBindingSources.delete(wall);
        wallRevisions.delete(wall);
        scopedState.delete(id);
    }
});

test('Late frames replay one snapshot, ignore stale updates and detach', () => {
    const bus = {},
        received: number[] = [];
    const sample: Snapshot = {
        type: 'workspace_public',
        project: 'p',
        wall: 'w',
        commit: 'c',
        generation: 'g',
        sequence: 3,
        updated: 1,
        value: null
    };
    const port = {
        postMessage: (m: Snapshot) => received.push(m.sequence)
    } as unknown as MessagePort;
    acceptSnapshot(bus, sample);
    const off = followSnapshot('w', 'p', 'c', port);
    acceptSnapshot(bus, { ...sample, sequence: 2 });
    acceptSnapshot(bus, { ...sample, sequence: 4 });
    off();
    acceptSnapshot(bus, { ...sample, sequence: 5 });
    clearSnapshot(bus);
    expect(received).toEqual([3, 4]);
});
test('SDK subscriptions deduplicate named fields, detect event gaps and cancel cues', async () => {
    const { subscribe, subscribeEvents, subscribeCue } =
        await import('../../../../packages/sdk/index.js');
    const { port1, port2 } = new MessageChannel();
    const root = globalThis as typeof globalThis & { vizzyPort?: MessagePort };
    const previous = root.vizzyPort;
    root.vizzyPort = port1;
    const values: unknown[] = [];
    const events: unknown[] = [];
    const cues: unknown[] = [];
    const stop = subscribe('count', (v) => values.push(v));
    const stopEvents = subscribeEvents('recent', (v, info) => events.push([v, info.gap]));
    const stopCue = subscribeCue('cue', (v) => cues.push(v));
    const send = (
        sequence: number,
        generation: string,
        count: number,
        ids: number[],
        effectiveAt: number
    ) => {
        port1.dispatchEvent(
            new MessageEvent('message', {
                data: {
                    type: 'workspace_public',
                    generation,
                    sequence,
                    value: {
                        count,
                        recent: ids.map((i) => ({ sequence: i, value: i })),
                        cue: { effectiveAt, value: sequence }
                    }
                }
            })
        );
    };
    try {
        send(1, 'a', 7, [1, 2], Date.now() + 60000);
        send(2, 'a', 7, [2, 4], 1);
        send(1, 'a', 6, [1], 1);
        stop();
        stop();
        send(1, 'b', 8, [1], 2);
        expect(values).toEqual([7]);
        expect(events).toEqual([
            [1, false],
            [2, false],
            [4, true],
            [1, false]
        ]);
        expect(cues).toEqual([2, 1]);
    } finally {
        stop();
        stopEvents();
        stopCue();
        port1.close();
        port2.close();
        root.vizzyPort = previous;
    }
});

test('quiet SDK frames track clock corrections without state callbacks', async () => {
    const { serverNow } = await import('../../../../packages/sdk/index.js');
    const root = globalThis as typeof globalThis & { vizzyPort?: MessagePort };
    const old = root.vizzyPort;
    const { port1, port2 } = new MessageChannel();
    try {
        root.vizzyPort = port1;
        serverNow();
        port1.dispatchEvent(
            new MessageEvent('message', { data: { type: 'workspace_clock', clockOffset: 5300 } })
        );
        expect(Math.abs(serverNow() - Date.now() - 5300)).toBeLessThan(10);
    } finally {
        root.vizzyPort = old;
        port1.close();
        port2.close();
    }
});

test('presentation frame subscriptions sample host time and can stop inside a callback', async () => {
    const { onPresentationFrame } = await import('../../../../packages/sdk/index.js');
    const oldRequest = globalThis.requestAnimationFrame;
    const oldCancel = globalThis.cancelAnimationFrame;
    const pending = new Map<number, FrameRequestCallback>();
    let id = 0;
    try {
        globalThis.requestAnimationFrame = (cb) => {
            pending.set(++id, cb);
            return id;
        };
        globalThis.cancelAnimationFrame = (key) => {
            pending.delete(key);
        };
        let sampled = 0;
        const stop = onPresentationFrame((now) => {
            sampled = now;
            stop();
        });
        const before = Date.now();
        pending.get(1)!(performance.now());
        expect(sampled).toBeGreaterThanOrEqual(before - 2);
        expect(sampled).toBeLessThanOrEqual(Date.now());
        expect(pending.size).toBe(0);
        stop();
    } finally {
        globalThis.requestAnimationFrame = oldRequest;
        globalThis.cancelAnimationFrame = oldCancel;
    }
});
