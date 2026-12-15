import { expect, test } from 'bun:test';

import { compareSeams } from './playback-seams';

function sample(at: number, ptsMs: number, strip: string) {
    return { at, ptsUs: ptsMs * 1000, strip };
}

test('distinguishes colour differences from a different decoded frame across a loop', () => {
    const result = compareSeams(
        [sample(0, 990, 'a'), sample(20, 10, 'abc'), sample(45, 40, 'same')],
        [sample(1, 10, 'abc'), sample(28, 10, 'abd'), sample(45, 65, 'same')],
        1000
    );
    expect(result).toMatchObject({
        pairs: 3,
        equal: 1,
        tightPairs: 2,
        tightMismatch: 1,
        commonPts: 1,
        divergentPts: 1,
        samePtsMismatch: 1,
        maxSamePtsChannelDelta: 1,
        differentPtsMismatch: 1,
        mismatchGapP50Ms: 20,
        mismatchGapMaxMs: 20
    });
});

test('pairs the nearest refresh and still compares media timestamps outside the wall window', () => {
    const result = compareSeams(
        [sample(0, 0, 'x'), sample(15, 15, 'y')],
        [sample(10, 15, 'y'), sample(26, 0, 'x')],
        1000
    );
    expect(result).toMatchObject({
        pairs: 1,
        equal: 1,
        tightPairs: 0,
        commonPts: 2,
        divergentPts: 0,
        mismatchGapP50Ms: null
    });
});
