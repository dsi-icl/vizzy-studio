import { describe, expect, mock, test } from 'bun:test';

import { accountRole, accountRoles, hasPermission, permissions } from '@repo/db/permissions';

import { canEditIn } from '../../src/lib/projectRole';
import { canBindWall, canEditSlideshow, canManageSlideshow } from '../../src/lib/signageAccess';
import { collectionsStub } from './serverStubs';

// Two Users on one project: what each may do there comes from their project role.
const project = {
    _id: 'p1',
    createdBy: 'owner@example.test',
    collaborators: [
        { email: 'owner@example.test', role: 'owner' as const },
        { email: 'viewer@example.test', role: 'viewer' as const },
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

const projectViewer = { email: 'viewer@example.test', role: 'user' };
const projectEditor = { email: 'editor@example.test', role: 'user' };
const unknown = { email: 'editor@example.test', role: 'superuser' };

describe('the account roles (decision 107)', () => {
    test('are User, Operator and Administrator, and a new or unset account is a User', () => {
        expect(accountRole(undefined)).toBe('user');
        expect(accountRole(null)).toBe('user');
        for (const role of ['user', 'operator', 'admin'] as const) {
            expect(accountRole(role)).toBe(role);
            expect(hasPermission({ role }, 'projects.edit')).toBe(true);
        }
    });
    test('an unknown stored role, the retired Viewer and Editor included, holds no capability', () => {
        for (const role of ['superuser', 'ADMIN', 'viewer', 'editor']) {
            expect(accountRole(role)).toBeNull();
            expect(accountRoles({ role })).toEqual([]);
            for (const key of permissions) expect(hasPermission({ role }, key)).toBe(false);
        }
    });
    test('the server lets a project editor edit and a project viewer only view', async () => {
        expect(await canEditProject(projectViewer, 'p1')).toBe(false);
        expect(await canEditProject(projectEditor, 'p1')).toBe(true);
        expect(await canEditProject(unknown, 'p1')).toBe(false);
        expect(await ownsProject({ email: 'owner@example.test', role: 'user' }, 'p1')).toBe(true);
        expect(await ownsProject({ email: 'owner@example.test', role: 'superuser' }, 'p1')).toBe(
            false
        );
    });
    test('Studio opens the read-only editor for a project viewer, and editing for a project editor', () => {
        // The editor route is read-only exactly when canEditIn is false (decision 100).
        expect(canEditIn(project, projectViewer)).toBe(false);
        expect(canEditIn(project, projectEditor)).toBe(true);
        expect(canEditIn(project, unknown)).toBe(false);
    });
    test('an unknown role neither shows drafts nor builds signage loops', () => {
        const wall = { allowLivePreview: true };
        expect(canBindWall(unknown, wall)).toBe(false);
        expect(canBindWall(projectEditor, wall)).toBe(true);
        const own = { createdBy: unknown.email, collaborators: [] };
        expect(canEditSlideshow(unknown, own)).toBe(false);
        expect(canManageSlideshow(unknown, own)).toBe(false);
        expect(canEditSlideshow(projectEditor, own)).toBe(true);
    });
});
