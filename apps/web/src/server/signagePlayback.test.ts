import { expect, test } from 'bun:test';

import type { SignageSlideEntry } from '@repo/db/documents';

import { advance, type LoopConfiguration } from './signagePlayback';

const entry = (id: string): SignageSlideEntry => ({ id, projectId: 'p-' + id, slideId: 's-' + id });
const loop = (updatedAt: number, ids: string[]): LoopConfiguration => ({
    updatedAt,
    entries: ids.map(entry),
    defaultDisplayDurationMs: 20_000,
    defaultGapDurationMs: 0
});
const resolve = async (e: SignageSlideEntry) => ({
    projectId: e.projectId,
    commitId: 'release',
    slideId: e.slideId
});

/** Play `show` from the start and move on to its second entry. */
async function playingSecond(show: LoopConfiguration) {
    const first = await advance(show, undefined, 0, resolve);
    return advance(show, first, 20_000, resolve);
}

// GAL-63, GAL-69: the owner's editor saves while the loop plays; no save restarts it.
test('a save that does not touch the entries keeps the loop where it is', async () => {
    const playing = await playingSecond(loop(1, ['a', 'b', 'c']));
    expect(playing.entryId).toBe('b');
    const renamed = await advance(loop(2, ['a', 'b', 'c']), playing, 25_000, resolve);
    expect(renamed).toEqual({ ...playing, config: 2 });
});

test('reordering resumes at the same entry, wherever it moved', async () => {
    const playing = await playingSecond(loop(1, ['a', 'b', 'c']));
    const reordered = await advance(loop(2, ['c', 'a', 'b']), playing, 25_000, resolve);
    expect(reordered).toEqual({ ...playing, config: 2, index: 2 });
    // When its time is up, the loop goes on from there.
    expect((await advance(loop(2, ['c', 'a', 'b']), reordered, 40_000, resolve)).entryId).toBe('c');
});

test('removing the playing entry moves on to what follows it, not to the start', async () => {
    const playing = await playingSecond(loop(1, ['a', 'b', 'c']));
    const next = await advance(loop(2, ['a', 'c']), playing, 25_000, resolve);
    expect(next).toMatchObject({ config: 2, entryId: 'c', index: 1 });
    expect(next.deadline.getTime()).toBe(45_000);
    // The last entry removed wraps round to the first.
    const last = await advance(loop(1, ['a', 'b', 'c']), playing, 40_000, resolve);
    expect((await advance(loop(3, ['a', 'b']), last, 45_000, resolve)).entryId).toBe('a');
});
