import { expect, mock, test } from 'bun:test';

import { DEFAULT_STAGE_LAYOUT } from '@repo/db/schema';

// GAL-20 and GAL-23 against stand-in collections: the checks before a bind writes anything.
const PROJECT = 'project-a';
const COMMIT = 'commit-a';
const wideWall = { wallId: 'wide', layoutTemplate: DEFAULT_STAGE_LAYOUT };
const commit = {
    projectId: PROJECT,
    stageId: 'main',
    content: { slides: [{ id: 'slide-1' }] }
};
// A 2 × 2 presentation for the 16 × 4 wall.
const project = {
    stages: [{ id: 'main', layout: { ...DEFAULT_STAGE_LAYOUT, columns: 2, rows: 2 } }]
};
mock.module('~/server/collections', () => ({
    dbCol: {
        signageSlideshows: { findEnabledByTargetWall: async () => null },
        commits: { findById: async () => commit },
        projects: { findById: async () => project },
        walls: {
            findOne: async ({ wallId }: { wallId: string }) => (wallId === 'wide' ? wideWall : null)
        }
    },
    collections: {}
}));

const { performLiveBind } = await import('./bus.binding');

test('a Gallery cannot show a presentation whose layout the wall does not take', async () => {
    for (const source of ['gallery', 'live'] as const)
        expect(await performLiveBind('wide', PROJECT, COMMIT, 'slide-1', source)).toEqual({
            ok: false,
            error: 'layout_mismatch'
        });
});

test('a bind to a wall that does not exist says so', async () => {
    expect(await performLiveBind('nowhere', PROJECT, COMMIT, 'slide-1', 'gallery')).toEqual({
        ok: false,
        error: 'unknown_wall'
    });
});
