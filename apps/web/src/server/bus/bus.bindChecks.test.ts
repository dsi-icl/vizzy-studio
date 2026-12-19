import { expect, test } from 'bun:test';

import { DEFAULT_STAGE_LAYOUT } from '@repo/db/schema';

import { checkBindTarget } from './bus.bindChecks';

// The 16 × 4 wall and a 2 × 2 presentation.
const wall = { bindingRevision: 3, layoutTemplate: DEFAULT_STAGE_LAYOUT };
const stages = [{ id: 'main', layout: { ...DEFAULT_STAGE_LAYOUT, columns: 2, rows: 2 } }];

// GAL-23: the server refuses a layout the wall does not take, whoever asks, Gallery included.
test('a presentation whose layout the wall does not take is refused', () => {
    expect(checkBindTarget(stages, 'main', wall)).toEqual({ error: 'layout_mismatch' });
});

test('a matching layout, or a wall with no layout set, binds', () => {
    const fits = [{ id: 'main', layout: DEFAULT_STAGE_LAYOUT }];
    expect(checkBindTarget(fits, 'main', wall)).toEqual({ stage: fits[0], revision: 3 });
    expect(checkBindTarget(stages, 'main', { bindingRevision: 3 })).toEqual({
        stage: stages[0],
        revision: 3
    });
});

test('an unknown stage or a moved binding is refused with its reason', () => {
    expect(checkBindTarget(stages, 'other', wall)).toEqual({ error: 'invalid_stage' });
    expect(checkBindTarget(stages, 'main', wall, 2)).toEqual({ error: 'stale_binding' });
});
