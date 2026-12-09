import { describe, expect, test } from 'bun:test';

import {
    HEARTBEAT_INTERVAL_MS,
    isServerLive,
    pickLeastLoaded,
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
