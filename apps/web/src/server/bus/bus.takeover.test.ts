import { afterEach, expect, test } from 'bun:test';

import type { Peer } from 'crossws';

import { galleriesByWallId, peers, type PeerEntry } from '~/lib/busState.state';

import {
    BIND_OVERRIDE_TIMEOUT_MS,
    bindOverridePending,
    pendingBindOverrideByWall,
    pendingBindOverrides,
    withdrawBindOverride
} from './bus.takeover';

function entry(id: string, meta: PeerEntry['meta']) {
    const sent: unknown[] = [];
    const peer = { id, send: (raw: string) => sent.push(JSON.parse(raw)) } as unknown as Peer;
    return { entry: { peer, meta } as PeerEntry, sent };
}

const wallId = 'takeover-test-wall';
let fired = false;

function ask(requestId: string, requesterPeerId: string) {
    const expiresAt = Date.now() + BIND_OVERRIDE_TIMEOUT_MS;
    pendingBindOverrides.set(requestId, {
        requestId,
        requesterPeerId,
        wallId,
        projectId: 'p',
        commitId: 'c',
        slideId: 's',
        revision: 1,
        expiresAt,
        timer: setTimeout(() => (fired = true), 50)
    });
    pendingBindOverrideByWall.set(wallId, requestId);
    return expiresAt;
}

afterEach(() => {
    pendingBindOverrides.clear();
    pendingBindOverrideByWall.clear();
    galleriesByWallId.delete(wallId);
    peers.delete('requester');
    peers.delete('stranger');
});

test('Cancel withdraws the request on the server and reaches the Gallery at once', async () => {
    const requester = entry('requester', { specimen: 'editor' });
    const gallery = entry('gallery', { specimen: 'gallery', wallId });
    peers.set('requester', requester.entry);
    galleriesByWallId.set(wallId, new Set([gallery.entry]));
    ask('r1', 'requester');

    // Another connection cannot withdraw it, and the Gallery hears nothing.
    expect(withdrawBindOverride('stranger', 'r1', wallId)).toBe(false);
    expect(withdrawBindOverride('requester', 'r1', 'another-wall')).toBe(false);
    expect(gallery.sent).toEqual([]);
    expect(pendingBindOverrides.has('r1')).toBe(true);

    expect(withdrawBindOverride('requester', 'r1', wallId)).toBe(true);
    const withdrawn = {
        type: 'bind_override_result',
        requestId: 'r1',
        wallId,
        allow: false,
        reason: 'withdrawn'
    };
    expect(gallery.sent).toEqual([withdrawn]);
    expect(requester.sent).toEqual([withdrawn]);
    expect(pendingBindOverrides.has('r1')).toBe(false);
    expect(pendingBindOverrideByWall.has(wallId)).toBe(false);
    // The lapse timer is gone with it: no timeout result follows the withdrawal.
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(fired).toBe(false);
    expect(withdrawBindOverride('requester', 'r1', wallId)).toBe(false);
});

test('the requester is told when the server request lapses, by the server clock', () => {
    const expiresAt = ask('r2', 'requester');
    clearTimeout(pendingBindOverrides.get('r2')!.timer);
    expect(bindOverridePending({ requestId: 'r2', wallId, expiresAt }, expiresAt - 20_000)).toEqual(
        {
            type: 'bind_override_pending',
            requestId: 'r2',
            wallId,
            expiresAt,
            now: expiresAt - 20_000
        }
    );
    expect(BIND_OVERRIDE_TIMEOUT_MS).toBe(20_000);
});
