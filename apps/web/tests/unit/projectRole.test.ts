import { expect, mock, test } from 'bun:test';

import { collectionsStub, uploadTokensStub } from './serverStubs';

// The server checks the project given; the database and upload tokens stay out.
const project = {
    id: 'project',
    createdBy: 'creator@test.local',
    collaborators: [
        { email: 'owner@test.local', role: 'owner' },
        { email: 'editor@test.local', role: 'editor' },
        { email: 'viewer@test.local', role: 'viewer' }
    ]
};
mock.module('../../src/server/collections', () =>
    collectionsStub({
        dbCol: { projects: { findById: async () => project } },
        collections: {}
    })
);
mock.module('../../src/lib/uploadTokens', uploadTokensStub);

const { canEditIn, projectRoleOf } = await import('../../src/lib/projectRole');
const { canEditProject, canViewProject, ownsProject } =
    await import('../../src/server/projectAuthz');

test('the client and the server give the same roles, from the collaborators alone', async () => {
    for (const email of [
        'owner@test.local',
        'editor@test.local',
        'viewer@test.local',
        'creator@test.local',
        'stranger@test.local'
    ]) {
        const person = { email, role: 'user' };
        expect(canEditIn(project as never, person)).toBe(await canEditProject(person, 'project'));
        expect(projectRoleOf(project as never, person) === 'owner').toBe(
            await ownsProject(person, 'project')
        );
    }
    // Creating a project grants no role on its own.
    expect(projectRoleOf(project as never, { email: 'creator@test.local' })).toBeNull();
});

test('viewing follows the same rule: any collaborator, and not a creator who is not one', async () => {
    const views = async (email: string) => canViewProject({ email, role: 'user' }, 'project');
    expect(await views('viewer@test.local')).toBe(true);
    expect(await views('owner@test.local')).toBe(true);
    expect(await views('creator@test.local')).toBe(false);
    expect(await views('stranger@test.local')).toBe(false);
});
