import { afterEach, expect, test } from 'bun:test';

import type { Peer } from 'crossws';

import {
    galleriesByWallId,
    galleryLeftAt,
    indexGallery,
    unindexGallery,
    type PeerEntry
} from '~/lib/busState.state';
import { clusterSlot } from '~/server/cluster/access';
import { processSlots } from '~/server/processSlot';

import { requiresRoomApproval } from './bus.approval';
import { GALLERY_RECONNECT_GRACE_MS, galleryRoomWalls, roomPresence } from './bus.takeover';

const wallId = 'room-presence-wall';
const gallery = {
    peer: { id: 'room-presence-gallery' } as unknown as Peer,
    meta: { specimen: 'gallery', wallId }
} as PeerEntry;
const peer = gallery.peer;

type Presence = { walls: unknown[]; editors: string[]; galleries: string[] };
function peerGateway(remote: Presence[] | null, complete = true) {
    processSlots[clusterSlot] = {
        current: {
            remotePresence: () => remote,
            wallReports: () => ({ reports: [], complete })
        } as never,
        stop: async () => {}
    };
}
const knownEmpty = () => peerGateway([{ walls: [], editors: [], galleries: [] }]);
const studio = (now: number) =>
    requiresRoomApproval(
        {
            signage: false,
            holder: 'live',
            ownedByRequester: false,
            otherGalleries: roomPresence(wallId, undefined, now)
        },
        'studio'
    );

afterEach(() => {
    galleriesByWallId.delete(wallId);
    galleryLeftAt.delete(wallId);
    delete processSlots[clusterSlot];
});

// GAL-47: a Gallery reloading or reconnecting is still the room.
test('a Gallery that left within the reconnect grace is still the room', () => {
    knownEmpty();
    indexGallery(wallId, gallery);
    unindexGallery(wallId, gallery);
    const leftAt = galleryLeftAt.get(wallId)!;
    expect(roomPresence(wallId, undefined, leftAt + GALLERY_RECONNECT_GRACE_MS - 1)).toBe(true);
    expect(studio(leftAt + GALLERY_RECONNECT_GRACE_MS - 1)).toEqual({ route: 'approve-in-room' });
    // Peers see it in this gateway's presence report too.
    expect(galleryRoomWalls(leftAt + 1)).toContain(wallId);
    // Coming back clears the grace: the Gallery is simply connected.
    indexGallery(wallId, gallery);
    expect(galleryLeftAt.has(wallId)).toBe(false);
    expect(roomPresence(wallId)).toBe(true);
    expect(roomPresence(wallId, peer.id)).toBe(false);
});

test('a Gallery offline past the grace, with every gateway known, lets Studio go live directly', () => {
    knownEmpty();
    indexGallery(wallId, gallery);
    unindexGallery(wallId, gallery);
    const past = galleryLeftAt.get(wallId)! + GALLERY_RECONNECT_GRACE_MS;
    expect(roomPresence(wallId, undefined, past)).toBe(false);
    expect(studio(past)).toEqual({ route: 'direct', reason: 'no_gallery' });
    expect(galleryRoomWalls(past)).not.toContain(wallId);
    // A Gallery of the wall on another gateway is the room.
    peerGateway([{ walls: [], editors: [], galleries: [wallId] }]);
    expect(studio(past)).toEqual({ route: 'approve-in-room' });
});

// GAL-48: unknown presence fails closed.
test('unknown or incomplete presence on any gateway counts as a Gallery in the room', () => {
    peerGateway(null);
    expect(roomPresence(wallId)).toBeNull();
    expect(studio(Date.now())).toEqual({ route: 'approve-in-room' });
    peerGateway([{ walls: [], editors: [], galleries: [] }], false);
    expect(roomPresence(wallId)).toBeNull();
    expect(studio(Date.now())).toEqual({ route: 'approve-in-room' });
    // A single gateway knows its own room.
    delete processSlots[clusterSlot];
    expect(studio(Date.now())).toEqual({ route: 'direct', reason: 'no_gallery' });
});
