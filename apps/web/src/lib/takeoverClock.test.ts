import { expect, test } from 'bun:test';

import { takeoverDeadline, takeoverLeft } from './takeoverClock';

test('the countdown runs from the message’s arrival, whatever the device clock (countdown basis)', () => {
    // The kiosk clock runs 25 s ahead of the server. The server sent 18 s left.
    const skew = 25_000;
    const arrived = 50_000 + skew;
    const clock = takeoverDeadline({ remainingMs: 18_000 }, arrived);
    expect(clock).toEqual({ deadline: arrived + 18_000, window: 18_000 });
    expect(takeoverLeft(clock, arrived)).toEqual({ seconds: 18, fraction: 1 });
    expect(takeoverLeft(clock, arrived + 9_000).seconds).toBe(9);
    expect(takeoverLeft(clock, arrived + 9_000).fraction).toBe(0.5);
    expect(takeoverLeft(clock, arrived + 40_000)).toEqual({ seconds: 0, fraction: 0 });
});

test('a request with no time left shows none', () => {
    expect(takeoverLeft(takeoverDeadline({ remainingMs: 0 }, 5), 5)).toEqual({
        seconds: 0,
        fraction: 0
    });
});
