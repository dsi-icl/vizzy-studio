import { describe, expect, test } from 'bun:test';

import { galleryMayActOnWall } from './bus.galleryScope';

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

    test('a device reboots only its own wall', () => {
        expect(galleryMayActOnWall(lobbyDevice, 'reboot', 'lobby')).toBe(true);
        expect(galleryMayActOnWall(lobbyDevice, 'reboot', undefined)).toBe(true);
        expect(galleryMayActOnWall(lobbyDevice, 'reboot', 'observatory')).toBe(false);
    });

    test('an admin signed in on a Gallery may act on any wall', () => {
        const adminOnDevice = { ...admin, ...lobbyDevice };
        for (const auth of [admin, adminOnDevice]) {
            expect(galleryMayActOnWall(auth, 'bind_wall', 'observatory')).toBe(true);
            expect(galleryMayActOnWall(auth, 'unbind_wall', 'observatory')).toBe(true);
            expect(galleryMayActOnWall(auth, 'reboot', 'observatory')).toBe(true);
        }
    });

    test('a Gallery with neither a device nor an admin acts on nothing', () => {
        const wallDevice = { device: { kind: 'wall', wallId: 'lobby' } };
        expect(galleryMayActOnWall(undefined, 'bind_wall', 'lobby')).toBe(false);
        expect(galleryMayActOnWall({ user: { role: 'editor' } }, 'bind_wall', 'lobby')).toBe(false);
        expect(galleryMayActOnWall(wallDevice, 'bind_wall', 'lobby')).toBe(false);
    });
});
