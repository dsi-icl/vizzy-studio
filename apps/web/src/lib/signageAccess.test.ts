import { expect, test } from 'bun:test';

import { previewChoice } from './previewChoice';
import { canBindWall } from './signageAccess';

const stage = { columns: 1, rows: 1, screenWidth: 1920, screenHeight: 1080 };
const editor = { role: 'user' } as const;

// PLT-23, PLT-84: the wall's own setting decides whether Studio may show a draft on it. There is
// no "Manager override": administrators and operators are refused like everyone else.
test('only a wall that accepts drafts takes a draft from Studio', () => {
    expect(canBindWall(editor, { allowLivePreview: true })).toBe(true);
    for (const role of ['admin', 'operator', 'user'] as const)
        for (const wall of [{ allowLivePreview: false }, { allowLivePreview: null }, {}, null])
            expect(canBindWall({ role }, wall)).toBe(false);
    // PLT-10: a Viewer shows no drafts, even on a wall that accepts them.
    expect(canBindWall({ role: 'viewer' }, { allowLivePreview: true })).toBe(false);
});

test('the wall picker gives the reason on a wall that refuses drafts', () => {
    const wall = { allowLivePreview: false, connectedNodes: 1, layoutTemplate: stage };
    expect(
        previewChoice(stage, { ...wall, livePreviewAllowed: canBindWall(editor, wall) }).reason
    ).toBe('Live preview disabled');
});
