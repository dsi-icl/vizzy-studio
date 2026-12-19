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
