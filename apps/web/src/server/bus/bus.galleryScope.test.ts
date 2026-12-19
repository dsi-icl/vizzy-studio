import { describe, expect, test } from 'bun:test';

import { galleryMayActOnWall, refreshGalleryWall } from './bus.galleryScope';

const lobbyDevice = { device: { kind: 'gallery', wallId: 'lobby' } };
const admin = { user: { role: 'admin' } };
const lobbyGallery = { specimen: 'gallery', wallId: 'lobby', authContext: lobbyDevice };

describe('Gallery wall scope', () => {
    test('an enrolled device acts only on its assigned wall', () => {
        expect(galleryMayActOnWall(lobbyGallery, 'lobby')).toBe(true);
        // Another wall, no wall, or a wall-less Gallery: refused.
        expect(galleryMayActOnWall(lobbyGallery, 'observatory')).toBe(false);
        expect(galleryMayActOnWall(lobbyGallery, undefined)).toBe(false);
        expect(
            galleryMayActOnWall({ specimen: 'gallery', authContext: lobbyDevice }, 'lobby')
        ).toBe(false);
        // A device whose assignment no longer matches the connection's wall.
        expect(
            galleryMayActOnWall(
                { specimen: 'gallery', wallId: 'observatory', authContext: lobbyDevice },
                'observatory'
            )
        ).toBe(false);
    });

    test('a device with no assigned wall acts on nothing', () => {
        const unassigned = { device: { kind: 'gallery' } };
        expect(
            galleryMayActOnWall(
                { specimen: 'gallery', wallId: 'lobby', authContext: unassigned },
                'lobby'
            )
        ).toBe(false);
    });

    // PLT-82: no role bypasses the room. An administrator on a Gallery acts on that Gallery's
    // wall, as an enrolled device does, and never on another.
    test('an admin on a Gallery acts on that Gallery’s wall, never another', () => {
        const adminOnDevice = { ...admin, ...lobbyDevice };
        for (const authContext of [admin, adminOnDevice]) {
            const gallery = { specimen: 'gallery', wallId: 'lobby', authContext };
            expect(galleryMayActOnWall(gallery, 'lobby')).toBe(true);
            expect(galleryMayActOnWall(gallery, 'observatory')).toBe(false);
        }
        expect(
            galleryMayActOnWall({ specimen: 'gallery', authContext: admin }, 'observatory')
        ).toBe(false);
    });

    test('a Gallery with neither a device nor an admin, or another peer, acts on nothing', () => {
        const wallDevice = { device: { kind: 'wall', wallId: 'lobby' } };
        for (const authContext of [undefined, { user: { role: 'editor' } }, wallDevice])
            expect(
                galleryMayActOnWall({ specimen: 'gallery', wallId: 'lobby', authContext }, 'lobby')
            ).toBe(false);
        expect(galleryMayActOnWall({ ...lobbyGallery, specimen: 'controller' }, 'lobby')).toBe(
            false
        );
    });
});

test('Refresh reloads the screens of its own wall only, and nothing when refused', async () => {
    const rebooted: string[] = [];
    const reboot = (wallId: string) => {
        rebooted.push(wallId);
        return wallId === 'lobby' ? 4 : 9;
    };
    expect(await refreshGalleryWall(lobbyGallery, 'lobby', reboot)).toBe(4);
    expect(refreshGalleryWall(lobbyGallery, 'observatory', reboot)).toBeNull();
    expect(refreshGalleryWall(lobbyGallery, undefined, reboot)).toBeNull();
    expect(refreshGalleryWall({ ...lobbyGallery, wallId: undefined }, 'lobby', reboot)).toBeNull();
    expect(rebooted).toEqual(['lobby']);
});
