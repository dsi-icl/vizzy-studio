import { describe, expect, test } from 'bun:test';

import {
    HEARTBEAT_INTERVAL_MS,
    isServerLive,
    pickLeastLoaded,
    shouldFence,
    STALE_AFTER_MS
} from './serverRegistry.compute';
import type { ServerDocument } from './serverRegistry.types';

function server(overrides: Partial<ServerDocument> & { address: string }): ServerDocument {
    return { lastSeenAt: 0, peerCount: 0, startedAt: 0, ...overrides };
}

describe('isServerLive', () => {
    const now = 1_000_000;

    test('counts a server written one interval ago as live', () => {
        expect(isServerLive({ lastSeenAt: now - HEARTBEAT_INTERVAL_MS }, now)).toBe(true);
    });

    test('tolerates two missed heartbeats', () => {
        expect(isServerLive({ lastSeenAt: now - 2 * HEARTBEAT_INTERVAL_MS }, now)).toBe(true);
    });

    test('declares death only once three heartbeats are missed', () => {
        expect(isServerLive({ lastSeenAt: now - STALE_AFTER_MS }, now)).toBe(false);
        expect(isServerLive({ lastSeenAt: now - STALE_AFTER_MS + 1 }, now)).toBe(true);
    });
});

describe('pickLeastLoaded', () => {
    test('returns null when nothing is alive', () => {
        expect(pickLeastLoaded([])).toBeNull();
    });

    test('picks the fewest peers', () => {
        const picked = pickLeastLoaded([
            server({ address: '10.0.0.11:3000', peerCount: 64 }),
            server({ address: '10.0.0.12:3000', peerCount: 11 })
        ]);
        expect(picked?.address).toBe('10.0.0.12:3000');
    });

    test('breaks ties on address so every caller agrees', () => {
        const servers = [
            server({ address: '10.0.0.13:3000', peerCount: 5 }),
            server({ address: '10.0.0.11:3000', peerCount: 5 }),
            server({ address: '10.0.0.12:3000', peerCount: 5 })
        ];
        expect(pickLeastLoaded(servers)?.address).toBe('10.0.0.11:3000');
        expect(pickLeastLoaded([...servers].reverse())?.address).toBe('10.0.0.11:3000');
    });
});

describe('shouldFence', () => {
    const now = 1_000_000;

    test('does not fence while heartbeats are landing', () => {
        expect(shouldFence(now - HEARTBEAT_INTERVAL_MS, now)).toBe(false);
    });

    test('tolerates two missed writes, same as the liveness check', () => {
        expect(shouldFence(now - 2 * HEARTBEAT_INTERVAL_MS, now)).toBe(false);
    });

    test('fences once three writes have been missed', () => {
        expect(shouldFence(now - STALE_AFTER_MS, now)).toBe(true);
        expect(shouldFence(now - STALE_AFTER_MS - 60_000, now)).toBe(true);
    });

    test('fences no later than the readers declare this server dead', () => {
        // Both sides must use the same threshold, or a server could still be
        // serving at the moment another one claims its projects.
        const lastWrite = now - STALE_AFTER_MS;
        expect(isServerLive({ lastSeenAt: lastWrite }, now)).toBe(false);
        expect(shouldFence(lastWrite, now)).toBe(true);
    });

    test('fences on silence, not on a count of rejections', () => {
        // A write that hangs never rejects, so nothing would increment a failure
        // counter. Only elapsed time since the last success catches that case.
        expect(shouldFence(now - STALE_AFTER_MS, now)).toBe(true);
    });
});
