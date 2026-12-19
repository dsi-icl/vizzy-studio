import { afterEach, expect, test } from 'bun:test';

import type { Peer } from 'crossws';

import { galleriesByWallId, peers, type PeerEntry } from '~/lib/busState.state';

import {
    askOperators,
    askTheRoom,
    BIND_OVERRIDE_TIMEOUT_MS,
    OPERATOR_TAKEOVER_TIMEOUT_MS,
    bindOverridePending,
    bindRequestWithdrawn,
    closeBindRequest,
    gatewayBoot,
    openBindRequest,
    pendingBindOverrideByWall,
    pendingBindOverrides,
    promptJoiningGallery,
    takeoverHolderLive,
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
        timer: setTimeout(() => (fired = true), 50),
        approver: 'room',
        source: 'live'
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
    revision: 1,
    source: 'live' as const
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

test('the pending message carries the time left, not a clock reading', () => {
    const expiresAt = Date.now() + BIND_OVERRIDE_TIMEOUT_MS;
    expect(
        bindOverridePending(
            { requestId: 'r2', wallId, expiresAt, approver: 'room' },
            expiresAt - 20_000
        )
    ).toEqual({
        type: 'bind_override_pending',
        requestId: 'r2',
        wallId,
        remainingMs: 20_000,
        approver: 'room'
    });
    expect(BIND_OVERRIDE_TIMEOUT_MS).toBe(20_000);
});

// GAL-66, GAL-88: a signage takeover waits for an operator, 30 minutes at most (decision 24).
test('a signage request waits 30 minutes for an operator and never reaches the room', async () => {
    expect(OPERATOR_TAKEOVER_TIMEOUT_MS).toBe(30 * 60_000);
    const requester = entry('requester', { specimen: 'editor' });
    const gallery = entry('gallery', { specimen: 'gallery', wallId });
    peers.set('requester', requester.entry);
    galleriesByWallId.set(wallId, new Set([gallery.entry]));
    let closed = 0;
    const expiresAt = askOperators(
        'requester',
        { ...request('o1'), loopName: 'Welcome' },
        () => (closed += 1),
        30
    );
    expect(expiresAt).toBeNumber();
    expect(pendingBindOverrides.get('o1')?.approver).toBe('operator');
    expect(requester.sent).toEqual([
        expect.objectContaining({
            type: 'bind_override_pending',
            requestId: 'o1',
            approver: 'operator',
            loopName: 'Welcome'
        })
    ]);

    // With no answer it expires: the requester is told, the queue drops it, the room sees nothing.
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(requester.sent[1]).toEqual({
        type: 'bind_override_result',
        requestId: 'o1',
        wallId,
        allow: false,
        reason: 'timeout'
    });
    expect(closed).toBe(1);
    expect(gallery.sent).toEqual([]);
    expect(pendingBindOverrides.has('o1')).toBe(false);
});

test('a withdrawn signage request leaves the operators’ queue at once', () => {
    peers.set('requester', entry('requester', { specimen: 'editor' }).entry);
    let closed = 0;
    askOperators('requester', request('o2'), () => (closed += 1));
    expect(withdrawBindOverride('requester', 'o2', wallId)).toBe(true);
    expect(closed).toBe(1);
});

// Flow review #12: a Gallery asking for its own wall prompts the other Galleries, not itself.
test('the Gallery that asks is not prompted with its own request', () => {
    const asking = entry('asking', { specimen: 'gallery', wallId });
    const presenting = entry('presenting', { specimen: 'gallery', wallId });
    peers.set('asking', asking.entry);
    galleriesByWallId.set(wallId, new Set([asking.entry, presenting.entry]));
    expect(askTheRoom('asking', { ...request('g1'), source: 'gallery' }, 'Another Gallery')).toBe(
        true
    );
    expect(presenting.sent).toEqual([
        expect.objectContaining({ type: 'bind_override_requested', requestId: 'g1' })
    ]);
    expect(asking.sent).toEqual([
        expect.objectContaining({
            type: 'bind_override_pending',
            requestId: 'g1',
            approver: 'room'
        })
    ]);
    peers.delete('asking');
});

// Away Gallery: the wall's Gallery dropped just before Studio asked; it is asked when it is back.
test('a Gallery that returns while its room is asked is asked with the time left', () => {
    const requester = entry('requester', { specimen: 'editor' });
    peers.set('requester', requester.entry);
    galleriesByWallId.delete(wallId);
    expect(askTheRoom('requester', request('a1'), 'Ada')).toBe(true);

    const back = entry('back', { specimen: 'gallery', wallId });
    promptJoiningGallery(back.entry.peer, wallId);
    expect(back.sent).toEqual([
        expect.objectContaining({
            type: 'bind_override_requested',
            requestId: 'a1',
            requesterName: 'Ada',
            source: 'live'
        })
    ]);
    const prompt = back.sent[0] as { remainingMs: number };
    expect(prompt.remainingMs).toBeGreaterThan(BIND_OVERRIDE_TIMEOUT_MS - 1_000);
    expect(prompt.remainingMs).toBeLessThanOrEqual(BIND_OVERRIDE_TIMEOUT_MS);

    // The requester itself is never asked, and a settled request asks nobody.
    promptJoiningGallery(requester.entry.peer, wallId);
    expect(
        requester.sent.some((m) => (m as { type: string }).type === 'bind_override_requested')
    ).toBe(false);
    withdrawBindOverride('requester', 'a1', wallId);
    const late = entry('late', { specimen: 'gallery', wallId });
    promptJoiningGallery(late.entry.peer, wallId);
    expect(late.sent).toEqual([]);
});

// #18 b: an operator's answer lands only where the request is still held.
test('a request is live only on the gateway that still holds it', () => {
    ask('held', 'requester');
    expect(takeoverHolderLive(gatewayBoot(), 'held')).toBe(true);
    // This gateway restarted: the request is in the queue but not in memory.
    expect(takeoverHolderLive(gatewayBoot(), 'forgotten')).toBe(false);
    // Another gateway, with no cluster to vouch for it.
    expect(takeoverHolderLive('other-boot', 'held')).toBe(false);
    // A connected peer holds its own requests; a member it lost contact with cannot answer.
    const cluster = process as { __vizzyCluster?: unknown };
    cluster.__vizzyCluster = {
        current: {
            status: () => ({
                boot: 'me',
                stale: false,
                members: [
                    { boot: 'me', connected: true },
                    { boot: 'peer', connected: true },
                    { boot: 'gone', connected: false }
                ]
            })
        }
    };
    try {
        expect(takeoverHolderLive('peer', 'any')).toBe(true);
        expect(takeoverHolderLive('gone', 'any')).toBe(false);
        expect(takeoverHolderLive('me', 'held')).toBe(true);
    } finally {
        delete cluster.__vizzyCluster;
    }
});
