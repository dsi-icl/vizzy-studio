import { expect, test } from 'bun:test';

import { branchState } from '../../src/lib/branchState';

test('the branch list claims nothing about ahead or behind that it cannot know (VER-18)', () => {
    expect(branchState({ dirty: false, commit: 'c1' })).toBe('Every edit saved as a version');
    expect(branchState({ dirty: true, commit: 'c1' })).toBe('Shared draft · not a version yet');
    expect(branchState({ dirty: false, commit: '' })).toBe('No code yet');
    expect(branchState({ dirty: false, commit: 'c1' })).not.toMatch(/up to date|ahead|behind/i);
});
