import { describe, expect, test } from 'bun:test';

import { galleryMayActOnWall, galleryMayRefreshWall, refreshGalleryWall } from './bus.galleryScope';

const lobbyDevice = { device: { kind: 'gallery', wallId: 'lobby' } };
const admin = { user: { role: 'admin' } };

describe('Gallery wall scope', () => {
    test('an enrolled device binds and unbinds only its assigned wall', () => {
        expect(galleryMayActOnWall(lobbyDevice, 'bind_wall', 'lobby')).toBe(true);
        expect(galleryMayActOnWall(lobbyDevice, 'unbind_wall', 'lobby')).toBe(true);
        expect(galleryMayActOnWall(lobbyDevice, 'bind_wall', 'observatory')).toBe(false);
        expect(galleryMayActOnWall(lobbyDevice, 'unbind_wall', 'observatory')).toBe(false);
        expect(galleryMayActOnWall(lobbyDevice, 'bind_wall', undefined)).toBe(false);
    });

    test('a device with no assigned wall binds nothing', () => {
        const unassigned = { device: { kind: 'gallery' } };
        expect(galleryMayActOnWall(unassigned, 'bind_wall', 'lobby')).toBe(false);
        expect(galleryMayActOnWall(unassigned, 'bind_wall', undefined)).toBe(false);
    });

    test('Refresh reloads only the wall the Gallery is bound to', () => {
        const lobbyGallery = { specimen: 'gallery', wallId: 'lobby', authContext: lobbyDevice };
        expect(galleryMayRefreshWall(lobbyGallery, 'lobby')).toBe(true);
        // Another wall, no wall, or a wall-less Gallery: refused.
        expect(galleryMayRefreshWall(lobbyGallery, 'observatory')).toBe(false);
        expect(galleryMayRefreshWall(lobbyGallery, undefined)).toBe(false);
        expect(
            galleryMayRefreshWall({ specimen: 'gallery', authContext: lobbyDevice }, 'lobby')
        ).toBe(false);
        // A device whose assignment no longer matches the connection's wall.
        expect(
            galleryMayRefreshWall(
                { specimen: 'gallery', wallId: 'observatory', authContext: lobbyDevice },
                'observatory'
            )
        ).toBe(false);
        // A signed-in editor on an unenrolled Gallery, or another kind of peer.
        expect(
            galleryMayRefreshWall(
                { specimen: 'gallery', wallId: 'lobby', authContext: { user: { role: 'editor' } } },
                'lobby'
            )
        ).toBe(false);
        expect(galleryMayRefreshWall({ ...lobbyGallery, specimen: 'controller' }, 'lobby')).toBe(
            false
        );
    });

    test('an admin on a Gallery refreshes that Gallery’s wall, never another', () => {
        const adminGallery = { specimen: 'gallery', wallId: 'lobby', authContext: admin };
        expect(galleryMayRefreshWall(adminGallery, 'lobby')).toBe(true);
        expect(galleryMayRefreshWall(adminGallery, 'observatory')).toBe(false);
    });

    test('an admin signed in on a Gallery may act on any wall', () => {
        const adminOnDevice = { ...admin, ...lobbyDevice };
        for (const auth of [admin, adminOnDevice]) {
            expect(galleryMayActOnWall(auth, 'bind_wall', 'observatory')).toBe(true);
            expect(galleryMayActOnWall(auth, 'unbind_wall', 'observatory')).toBe(true);
        }
    });

    test('a Gallery with neither a device nor an admin acts on nothing', () => {
        const wallDevice = { device: { kind: 'wall', wallId: 'lobby' } };
        expect(galleryMayActOnWall(undefined, 'bind_wall', 'lobby')).toBe(false);
        expect(galleryMayActOnWall({ user: { role: 'editor' } }, 'bind_wall', 'lobby')).toBe(false);
        expect(galleryMayActOnWall(wallDevice, 'bind_wall', 'lobby')).toBe(false);
    });
});

test('Refresh reloads the screens of its own wall only, and nothing when refused', async () => {
    const rebooted: string[] = [];
    const reboot = (wallId: string) => {
        rebooted.push(wallId);
        return wallId === 'lobby' ? 4 : 9;
    };
    const lobbyGallery = {
        specimen: 'gallery',
        wallId: 'lobby',
        authContext: { device: { kind: 'gallery', wallId: 'lobby' } }
    };
    expect(await refreshGalleryWall(lobbyGallery, 'lobby', reboot)).toBe(4);
    expect(refreshGalleryWall(lobbyGallery, 'observatory', reboot)).toBeNull();
    expect(refreshGalleryWall(lobbyGallery, undefined, reboot)).toBeNull();
    expect(refreshGalleryWall({ ...lobbyGallery, wallId: undefined }, 'lobby', reboot)).toBeNull();
    expect(rebooted).toEqual(['lobby']);
});
