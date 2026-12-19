import { expect, mock, test } from 'bun:test';

import type { PeerEntry } from '~/lib/busState.state';

// Authorization is pure; only its denial log writes to the database.
const noAudit = async () => {};
mock.module('~/server/audit', () => ({
    buildAuditContext: () => ({}),
    logAudit: noAudit,
    logAuditSuccess: noAudit,
    logAuditDenied: noAudit,
    logAuditFailure: noAudit,
    logAuditError: noAudit
}));
const { isWsMessageAuthorized } = await import('./bus.authz');

const peer = (meta: Record<string, unknown>) =>
    ({ peer: { id: 'peer' }, meta }) as unknown as PeerEntry;
const admin = { user: { role: 'admin', email: 'admin@example.org' } };

// PLT-82: every route to a wall goes through the room approval policy (decision 5).
test('an administrator in Studio cannot bind a wall directly', () => {
    const editor = peer({ specimen: 'editor', authContext: admin });
    expect(
        isWsMessageAuthorized(
            editor,
            { type: 'bind_wall', wallId: 'lobby', projectId: 'p', commitId: 'c', slideId: 's' },
            null
        )
    ).toBe(false);
});

test('an administrator on a Gallery acts on that Gallery’s wall only', () => {
    const gallery = peer({ specimen: 'gallery', wallId: 'lobby', authContext: admin });
    for (const type of ['bind_wall', 'unbind_wall', 'reboot', 'bind_override_decision']) {
        expect(isWsMessageAuthorized(gallery, { type, wallId: 'lobby' }, null)).toBe(true);
        expect(isWsMessageAuthorized(gallery, { type, wallId: 'observatory' }, null)).toBe(false);
    }
});

test('only the requested wall’s own Gallery answers a takeover', () => {
    // An enrolled device opened with another wall's ?w= is still assigned to the lobby.
    const elsewhere = peer({
        specimen: 'gallery',
        wallId: 'observatory',
        authContext: { device: { kind: 'gallery', wallId: 'lobby' } }
    });
    expect(
        isWsMessageAuthorized(
            elsewhere,
            { type: 'bind_override_decision', wallId: 'observatory' },
            null
        )
    ).toBe(false);
    const unassigned = peer({
        specimen: 'gallery',
        wallId: 'observatory',
        authContext: { device: { kind: 'gallery' } }
    });
    expect(
        isWsMessageAuthorized(
            unassigned,
            { type: 'bind_override_decision', wallId: 'observatory' },
            null
        )
    ).toBe(false);
});

// Decision 37: the Gallery is open to anyone in the room. PLT-82 closed only Studio's direct
// bind_wall; anyone at the wall's own Gallery device still shows a project on it.
test('a visitor or a signed-in editor at the wall’s Gallery shows a project on its wall', () => {
    const bind = {
        type: 'bind_wall',
        wallId: 'lobby',
        projectId: 'p',
        commitId: 'c',
        slideId: 's'
    };
    const device = { kind: 'gallery', wallId: 'lobby', id: 'kiosk' };
    const visitor = peer({ specimen: 'gallery', wallId: 'lobby', authContext: { device } });
    const editorAtKiosk = peer({
        specimen: 'gallery',
        wallId: 'lobby',
        authContext: { device, user: { role: 'user', email: 'editor@example.org' } }
    });
    for (const entry of [visitor, editorAtKiosk]) {
        expect(isWsMessageAuthorized(entry, bind, null)).toBe(true);
        expect(isWsMessageAuthorized(entry, { ...bind, wallId: 'observatory' }, null)).toBe(false);
    }
    // The same editor in Studio asks through request_bind_wall instead.
    const studio = peer({
        specimen: 'editor',
        authContext: { user: { role: 'user', email: 'editor@example.org' } }
    });
    expect(isWsMessageAuthorized(studio, bind, null)).toBe(false);
});

// Decision 98: the standalone controller refreshes and ends its own wall, as the Gallery does.
test('a standalone controller refreshes and ends its own wall only', () => {
    const device = { device: { kind: 'controller', wallId: 'lobby', id: 'remote' } };
    for (const authContext of [device, admin]) {
        const controller = peer({ specimen: 'controller', wallId: 'lobby', authContext });
        for (const type of ['unbind_wall', 'reboot']) {
            expect(isWsMessageAuthorized(controller, { type, wallId: 'lobby' }, null)).toBe(true);
            expect(isWsMessageAuthorized(controller, { type, wallId: 'observatory' }, null)).toBe(
                false
            );
            expect(isWsMessageAuthorized(controller, { type }, null)).toBe(false);
        }
    }
});
