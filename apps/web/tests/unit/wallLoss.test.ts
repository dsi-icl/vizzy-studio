import { expect, test } from 'bun:test';

import { afterGrant } from '@repo/ui/components/project-card';

import { grantLoss, heldElsewhere, WALL_LOSS_NOTICE } from '../../src/lib/wallLoss';

test('a role or scope refusal says the Gallery may no longer present, blaming nobody', () => {
    for (const stillOurs of [true, false])
        expect(grantLoss('not-allowed', stillOurs)).toBe('not-allowed');
    expect(WALL_LOSS_NOTICE['not-allowed']).toBe('You can no longer present on this wall');
    expect(WALL_LOSS_NOTICE['not-allowed']).not.toContain('Someone else');
});

test('only another session on the wall reads as someone else presenting', () => {
    expect(grantLoss('taken', false)).toBe('taken');
    expect(WALL_LOSS_NOTICE.taken).toBe('Someone else is presenting on this wall now.');
    // A stale answer while the wall is still this card's, or an empty wall, loses nothing.
    expect(grantLoss('taken', true)).toBeNull();
    expect(grantLoss('unbound', false)).toBeNull();
    expect(WALL_LOSS_NOTICE['other-gallery']).toBe('Loaded from another Gallery');
});

test('a refused grant stops the controller for good, held or not', () => {
    expect(afterGrant({ refused: true }, true)).toBe('stop');
    expect(afterGrant({ refused: true }, false)).toBe('stop');
    expect(afterGrant(null, true)).toBe('retry');
    expect(afterGrant(null, false)).toBe('failed');
    expect(afterGrant('token', false)).toBe('use');
});

test('ending a card or its Undo leaves a wall held by another session alone', () => {
    // Studio, or another Gallery's project: Hold to end and Undo would unbind them.
    expect(heldElsewhere({ boundProjectId: 'p1', boundSource: 'live' }, 'p1')).toBe(true);
    expect(heldElsewhere({ boundProjectId: 'p2', boundSource: 'gallery' }, 'p1')).toBe(true);
    // This card's own presentation, or an empty wall, is its to end and to restore.
    expect(heldElsewhere({ boundProjectId: 'p1', boundSource: 'gallery' }, 'p1')).toBe(false);
    expect(heldElsewhere({ boundProjectId: null, boundSource: null }, 'p1')).toBe(false);
    expect(heldElsewhere(undefined, 'p1')).toBe(false);
});
