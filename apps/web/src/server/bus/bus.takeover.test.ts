import { afterEach, expect, test } from 'bun:test';

import type { Peer } from 'crossws';

import { galleriesByWallId, peers, type PeerEntry } from '~/lib/busState.state';

import {
    askTheRoom,
    BIND_OVERRIDE_TIMEOUT_MS,
    bindOverridePending,
    bindRequestWithdrawn,
    closeBindRequest,
    openBindRequest,
    pendingBindOverrideByWall,
    pendingBindOverrides,
    withdrawBindOverride,
    withdrawRequesterBindOverrides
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

const request = (requestId: string) => ({
    requestId,
    wallId,
    projectId: 'p',
    commitId: 'c',
    slideId: 's',
    revision: 1
});

test('Cancel before the room is asked: the room is never prompted and nothing can bind', () => {
    const requester = entry('requester', { specimen: 'editor' });
    const gallery = entry('gallery', { specimen: 'gallery', wallId });
    peers.set('requester', requester.entry);
    galleriesByWallId.set(wallId, new Set([gallery.entry]));

    // The request is still being checked when Cancel arrives.
    openBindRequest('r3', 'requester', wallId);
    expect(withdrawBindOverride('stranger', 'r3', wallId)).toBe(false);
    expect(bindRequestWithdrawn('r3')).toBe(false);
    expect(withdrawBindOverride('requester', 'r3', wallId)).toBe(true);
    expect(bindRequestWithdrawn('r3')).toBe(true);
    expect(requester.sent).toEqual([
        { type: 'bind_override_result', requestId: 'r3', wallId, allow: false, reason: 'withdrawn' }
    ]);

    // The checks finish: the room is not asked, so no approval has a request to bind.
    expect(askTheRoom('requester', request('r3'), null)).toBe(false);
    closeBindRequest('r3');
    expect(gallery.sent).toEqual([]);
    expect(pendingBindOverrides.has('r3')).toBe(false);
    expect(pendingBindOverrideByWall.has(wallId)).toBe(false);
    expect(requester.sent).toHaveLength(1);
});

test('a requester that disconnects while its request is checked never prompts the room', () => {
    const gallery = entry('gallery', { specimen: 'gallery', wallId });
    galleriesByWallId.set(wallId, new Set([gallery.entry]));
    openBindRequest('r4', 'requester', wallId);
    openBindRequest('r5', 'someone-else', wallId);
    withdrawRequesterBindOverrides('requester');
    expect(askTheRoom('requester', request('r4'), null)).toBe(false);
    expect(gallery.sent).toEqual([]);
    // Another requester's request is untouched.
    expect(bindRequestWithdrawn('r5')).toBe(false);
    closeBindRequest('r4');
    closeBindRequest('r5');
});

test('the room is asked, then the request lapses and both sides are told', async () => {
    const requester = entry('requester', { specimen: 'editor' });
    const gallery = entry('gallery', { specimen: 'gallery', wallId });
    peers.set('requester', requester.entry);
    galleriesByWallId.set(wallId, new Set([gallery.entry]));
    openBindRequest('r6', 'requester', wallId);
    expect(askTheRoom('requester', request('r6'), 'Ada', 30)).toBe(true);
    closeBindRequest('r6');
    expect(requester.sent).toEqual([
        expect.objectContaining({ type: 'bind_override_pending', requestId: 'r6', wallId })
    ]);
    expect(gallery.sent).toEqual([
        expect.objectContaining({
            type: 'bind_override_requested',
            requestId: 'r6',
            requesterName: 'Ada'
        })
    ]);

    await new Promise((resolve) => setTimeout(resolve, 80));
    const lapsed = {
        type: 'bind_override_result',
        requestId: 'r6',
        wallId,
        allow: false,
        reason: 'timeout'
    };
    expect(requester.sent).toEqual([expect.anything(), lapsed]);
    expect(gallery.sent).toEqual([expect.anything(), lapsed]);
    expect(pendingBindOverrides.has('r6')).toBe(false);
    expect(pendingBindOverrideByWall.has(wallId)).toBe(false);
});

test('the pending message carries the server clock', () => {
    const expiresAt = Date.now() + BIND_OVERRIDE_TIMEOUT_MS;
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
