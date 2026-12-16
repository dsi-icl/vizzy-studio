import { expect, test } from 'bun:test';

import { orderPlayback } from './playbackOrder';
test('concurrent video controls converge without comparing device clocks', () => {
    const a = {},
        b = {};
    const first = orderPlayback(a, 1, 'a')!,
        second = orderPlayback(b, 1, 'b')!;
    expect(orderPlayback(a, 1, 'b', second.counter)).toEqual(second);
    expect(orderPlayback(b, 1, 'a', first.counter)).toBeUndefined();
    const seek = orderPlayback(a, 1, 'a')!;
    expect(orderPlayback(b, 1, 'a', seek.counter)).toEqual(seek);
    expect(orderPlayback(a, 1, 'b', second.counter)).toBeUndefined();
    expect(orderPlayback(b, 1, 'a', seek.counter)).toBeUndefined();
    expect(orderPlayback(a, 2, 'a')?.counter).toBe(1);
});
