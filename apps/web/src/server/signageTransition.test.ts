import { expect, test } from 'bun:test';

import { runTransition } from './signageTransition';

test('transition recovers after a transient failure and caps backoff', async () => {
    const delays: number[] = [];
    let attempts = 0;
    const step = async () => {
        if (++attempts <= 2) throw new Error('lookup');
    };
    const run = (failures: number) =>
        runTransition(
            step,
            () => true,
            (delay) => delays.push(delay),
            failures
        );
    expect(await run(0)).toBe(false);
    expect(await run(20)).toBe(false);
    expect(await run(21)).toBe(true);
    expect(delays).toEqual([1000, 30000]);
});
test('a retired generation cannot schedule a retry or run a queued step', async () => {
    let active = true;
    let attempts = 0;
    const step = async () => {
        attempts++;
        active = false;
        throw new Error('lookup');
    };
    const run = () =>
        runTransition(
            step,
            () => active,
            () => {
                throw new Error('unexpected retry');
            },
            0
        );
    await run();
    await run();
    expect(attempts).toBe(1);
});
