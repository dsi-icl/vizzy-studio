import { expect, test } from 'bun:test';

import { SlideRevisionConflict } from '@repo/db/collections';

import { retrySlideCopy } from '../../src/server/yjs/retrySlideCopy';

test('a lost slide copy revision re-reads the current snapshot and commits once', async () => {
    let head = ['source'];
    let calls = 0;
    await retrySlideCopy(async () => {
        const seen = head;
        if (++calls === 1) head = [...head, 'peer'];
        if (head !== seen) throw new SlideRevisionConflict();
        head = [...seen, 'copy'];
    });
    expect(head).toEqual(['source', 'peer', 'copy']);
    expect(calls).toBe(2);
});

test('slide copy caps conflicts and never replays an ambiguous write', async () => {
    for (const [error, limit] of [
        [new SlideRevisionConflict(), 3],
        [new Error('write timeout'), 1]
    ] as const) {
        let calls = 0;
        await expect(
            retrySlideCopy(async () => {
                calls++;
                throw error;
            })
        ).rejects.toThrow(error.message);
        expect(calls).toBe(limit);
    }
});
