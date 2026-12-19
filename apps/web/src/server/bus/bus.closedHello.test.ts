import { afterEach, expect, mock, test } from 'bun:test';

import type { Peer } from 'crossws';

const wallId = 'closed-hello-wall';

// The Gallery's device record arrives after its socket has gone: a page replaced its first
// connection while the server was still looking the device up.
mock.module('~/server/devices', () => ({
    ensureDeviceByPublicKey: async () => ({
        id: 'closed-hello-gallery',
        status: 'active',
        assignedWallId: wallId
    })
}));

// The handshake has already resolved who is connecting; signing in plays no part here.
mock.module('~/server/requestAuthContext', () => ({
    resolveAuthContextFromRequest: async () => ({ authContext: {} })
}));
// Importing the bus creates collection objects; the Gallery's handshake never connects.
process.env.SERVER_DATABASE_URL ??= 'mongodb://127.0.0.1:27017/vizzy_closed_hello_test';

const { galleriesByWallId, galleryLeftAt, peers } = await import('~/lib/busState.state');
const { completeHelloRegistration } = await import('./bus.peers');
const { roomPresence } = await import('./bus.takeover');

const sent: unknown[] = [];
const closed = {
    id: 'closed-hello-peer',
    peers: new Set(),
    send: (message: unknown) => sent.push(message),
    close: () => {}
} as unknown as Peer;

afterEach(() => {
    galleriesByWallId.delete(wallId);
    galleryLeftAt.delete(wallId);
    peers.delete(closed.id);
});

// GAL-47: a Gallery whose socket closed during its handshake is not in the room. Registered, it
// would stay until the reaper found it, and Studio would ask a room that is gone.
test('a Gallery whose socket closed during its handshake does not join the room', async () => {
    const registration = await completeHelloRegistration(
        closed,
        { type: 'hello', specimen: 'gallery', devicePublicKey: 'key' } as never,
        {}
    );
    expect(registration).toEqual({ pendingEnrollment: false, rejected: true });
    expect(peers.has(closed.id)).toBe(false);
    expect(galleriesByWallId.has(wallId)).toBe(false);
    expect(roomPresence(wallId)).toBe(false);
    expect(sent).toEqual([]);
});
