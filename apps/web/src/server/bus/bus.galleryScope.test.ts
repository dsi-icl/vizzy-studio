import { describe, expect, test } from 'bun:test';

import { controllerMayActOnWall, galleryMayActOnWall, refreshOwnWall } from './bus.galleryScope';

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
    expect(await refreshOwnWall(lobbyGallery, 'lobby', reboot)).toBe(4);
    expect(refreshOwnWall(lobbyGallery, 'observatory', reboot)).toBeNull();
    expect(refreshOwnWall(lobbyGallery, undefined, reboot)).toBeNull();
    expect(refreshOwnWall({ ...lobbyGallery, wallId: undefined }, 'lobby', reboot)).toBeNull();
    expect(rebooted).toEqual(['lobby']);
});

// Decision 98: the standalone controller's Refresh and Hold to end follow the Gallery's rule.
describe('Standalone controller wall scope', () => {
    const lobbyController = {
        specimen: 'controller',
        wallId: 'lobby',
        authContext: { device: { kind: 'controller', wallId: 'lobby' } }
    };

    test('an enrolled controller or an administrator on it acts on its own wall only', () => {
        const adminOnController = { specimen: 'controller', wallId: 'lobby', authContext: admin };
        for (const meta of [lobbyController, adminOnController]) {
            expect(controllerMayActOnWall(meta, 'lobby')).toBe(true);
            expect(controllerMayActOnWall(meta, 'observatory')).toBe(false);
            expect(controllerMayActOnWall(meta, undefined)).toBe(false);
            expect(controllerMayActOnWall({ ...meta, wallId: undefined }, 'lobby')).toBe(false);
        }
    });

    test('a Gallery’s embedded controller, a visitor or another peer acts on nothing', () => {
        const portal = { portal: { wallId: 'lobby' } };
        for (const authContext of [
            portal,
            { ...admin, ...portal },
            { ...lobbyController.authContext, ...portal },
            undefined,
            { user: { role: 'user' } },
            { device: { kind: 'wall', wallId: 'lobby' } }
        ])
            expect(
                controllerMayActOnWall(
                    { specimen: 'controller', wallId: 'lobby', authContext },
                    'lobby'
                )
            ).toBe(false);
        expect(controllerMayActOnWall({ ...lobbyController, specimen: 'gallery' }, 'lobby')).toBe(
            false
        );
    });

    test('Refresh reloads the controller’s own wall only', async () => {
        const rebooted: string[] = [];
        const reboot = (wallId: string) => {
            rebooted.push(wallId);
            return 3;
        };
        expect(await refreshOwnWall(lobbyController, 'lobby', reboot)).toBe(3);
        expect(refreshOwnWall(lobbyController, 'observatory', reboot)).toBeNull();
        expect(rebooted).toEqual(['lobby']);
    });
});
