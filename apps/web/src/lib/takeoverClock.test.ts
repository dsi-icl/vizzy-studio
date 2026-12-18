import { expect, test } from 'bun:test';

import { takeoverDeadline, takeoverLeft } from './takeoverClock';

test('the countdown shows the time left on the server request, whatever the local clock', () => {
    // The server asked the room 2 s before this device heard of it; its clock is an hour ahead.
    const hour = 3_600_000;
    const clock = takeoverDeadline({ now: 1_000 + hour, expiresAt: 19_000 + hour }, 50_000);
    expect(clock).toEqual({ deadline: 68_000, window: 18_000 });
    expect(takeoverLeft(clock, 50_000)).toEqual({ seconds: 18, fraction: 1 });
    expect(takeoverLeft(clock, 59_000).seconds).toBe(9);
    expect(takeoverLeft(clock, 59_000).fraction).toBe(0.5);
    expect(takeoverLeft(clock, 90_000)).toEqual({ seconds: 0, fraction: 0 });
});

test('an expired request shows no time left', () => {
    expect(takeoverLeft(takeoverDeadline({ now: 30, expiresAt: 20 }, 5), 5)).toEqual({
        seconds: 0,
        fraction: 0
    });
});
