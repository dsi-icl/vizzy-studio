import { describe, expect, mock, test } from 'bun:test';

import { accountRole, accountRoles, hasPermission } from '@repo/db/permissions';

import { canEditIn } from '../../src/lib/projectRole';
import { canBindWall, canEditSlideshow, canManageSlideshow } from '../../src/lib/signageAccess';
import { collectionsStub } from './serverStubs';

// A project that lists both people as its editors: only the platform role differs.
const project = {
    _id: 'p1',
    createdBy: 'owner@example.test',
    collaborators: [
        { email: 'owner@example.test', role: 'owner' as const },
        { email: 'viewer@example.test', role: 'editor' as const },
        { email: 'editor@example.test', role: 'editor' as const }
    ]
};
mock.module('../../src/server/collections', () =>
    collectionsStub({
        dbCol: { projects: { findById: async (id: string) => (id === 'p1' ? project : null) } },
        collections: {}
    })
);
mock.module('../../src/lib/uploadTokens', () => ({ uploadOwnerForRevocation: async () => null }));
mock.module('../../src/server/wallMediaCookie', () => ({
    resolveWallMediaCookieAuthContext: async () => null
}));
const { canEditProject, ownsProject } = await import('../../src/server/projectAuthz');

const viewer = { email: 'viewer@example.test', role: 'viewer' };
const editor = { email: 'editor@example.test', role: 'user' };

describe('the Viewer rung (PLT-10)', () => {
    test('is its own account role, and the lowest', () => {
        expect(accountRole('viewer')).toBe('viewer');
        expect(accountRole(undefined)).toBe('user');
        expect(accountRole(null)).toBe('user');
        // An unknown stored role fails closed: it reads as Viewer and resolves no permission.
        expect(accountRole('superuser')).toBe('viewer');
        expect(accountRole('ADMIN')).toBe('viewer');
        expect(() => accountRoles({ role: 'superuser' })).toThrow();
        expect(accountRoles({ role: 'viewer' })).toEqual(['viewer']);
        expect(hasPermission(viewer, 'projects.edit')).toBe(false);
        for (const role of ['user', 'operator', 'admin'])
            expect(hasPermission({ role }, 'projects.edit')).toBe(true);
    });
    test('the server refuses a Viewer project edits even where the project makes them its editor', async () => {
        expect(await canEditProject(viewer, 'p1')).toBe(false);
        expect(await canEditProject(editor, 'p1')).toBe(true);
        expect(await ownsProject({ email: 'owner@example.test', role: 'viewer' }, 'p1')).toBe(
            false
        );
        expect(await ownsProject({ email: 'owner@example.test', role: 'user' }, 'p1')).toBe(true);
    });
    test('Studio hides editing from a Viewer as the server refuses it', () => {
        expect(canEditIn(project, viewer)).toBe(false);
        expect(canEditIn(project, editor)).toBe(true);
    });
    test('a Viewer neither shows drafts nor builds signage loops', () => {
        const wall = { allowLivePreview: true };
        expect(canBindWall(viewer, wall)).toBe(false);
        expect(canBindWall(editor, wall)).toBe(true);
        const own = { createdBy: viewer.email, collaborators: [] };
        expect(canEditSlideshow(viewer, own)).toBe(false);
        expect(canManageSlideshow(viewer, own)).toBe(false);
        expect(canEditSlideshow(editor, { ...own, createdBy: editor.email })).toBe(true);
    });
});
