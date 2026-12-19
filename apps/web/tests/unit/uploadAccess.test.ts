import { describe, expect, mock, test } from 'bun:test';

import { collectionsStub } from './serverStubs';

// One person, editor of p1, whose stored account changes between token issue and use.
const account: { email: string; role: string; banned?: boolean } = {
    email: 'editor@example.test',
    role: 'user'
};
const project = {
    _id: 'p1',
    createdBy: 'owner@example.test',
    collaborators: [{ email: 'editor@example.test', role: 'editor' as const }]
};
mock.module('../../src/server/collections', () =>
    collectionsStub({
        dbCol: { projects: { findById: async (id: string) => (id === 'p1' ? project : null) } },
        collections: {
            users: {
                findOne: async ({ email }: { email: string }) =>
                    email === account.email ? { ...account } : null
            }
        }
    })
);
mock.module('../../src/lib/uploadTokens', () => ({ uploadOwnerForRevocation: async () => null }));
mock.module('../../src/server/wallMediaCookie', () => ({
    resolveWallMediaCookieAuthContext: async () => null
}));
const { uploaderMayUse } = await import('../../src/server/uploadAccess');
const { PUBLIC_ASSET_PROJECT_ID } = await import('../../src/lib/constants');

// The token's owner, fixed when it was issued.
const token = { projectId: 'p1', userEmail: 'editor@example.test' };

describe('upload tokens follow the uploader’s current rights', () => {
    test('a role the platform does not know, between issue and use, stops the upload', async () => {
        account.role = 'user';
        expect(await uploaderMayUse(token)).toBe(true);
        account.role = 'superuser';
        expect(await uploaderMayUse(token)).toBe(false);
        account.role = 'user';
    });
    test('removal from the project, suspension or an unknown account stops it too', async () => {
        expect(await uploaderMayUse({ ...token, projectId: 'p2' })).toBe(false);
        account.banned = true;
        expect(await uploaderMayUse(token)).toBe(false);
        delete account.banned;
        expect(await uploaderMayUse({ ...token, userEmail: 'gone@example.test' })).toBe(false);
    });
    test('public media follows media.public', async () => {
        const media = { ...token, projectId: PUBLIC_ASSET_PROJECT_ID };
        account.role = 'operator';
        expect(await uploaderMayUse(media)).toBe(true);
        account.role = 'user';
        expect(await uploaderMayUse(media)).toBe(false);
    });
});
