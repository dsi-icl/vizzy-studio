import { expect, test } from 'bun:test';

import {
    createAutosave,
    SAVE_TIMEOUT_MESSAGE,
    SAVE_TIMEOUT_MS,
    STALE_LOOP_MESSAGE,
    type AutosaveState,
    type AutosaveTimers
} from './signageAutosave';

/** Timers the test fires by hand: the save delay by default, or those of another length. */
function manualTimers() {
    const pending = new Map<number, { run: () => void; ms: number }>();
    let next = 0;
    const timers: AutosaveTimers = {
        set: (run, ms) => {
            pending.set(++next, { run, ms });
            return next;
        },
        clear: (handle) => pending.delete(handle as number)
    };
    const fire = (ms = 700) => {
        const due = [...pending].filter(([, t]) => t.ms === ms);
        for (const [handle] of due) pending.delete(handle);
        for (const [, t] of due) t.run();
    };
    const count = (ms = 700) => [...pending.values()].filter((t) => t.ms === ms).length;
    return { timers, fire, count };
}

/** A write the test settles by hand. */
function manualWrites() {
    const calls: Array<{
        value: string;
        expected: number;
        keepalive: boolean;
        signal: AbortSignal;
        resolve: (version: number) => void;
        reject: (error: Error) => void;
    }> = [];
    const write = (
        value: string,
        expected: number,
        request: { signal: AbortSignal; keepalive: boolean }
    ) =>
        new Promise<number>((resolve, reject) =>
            calls.push({ value, expected, ...request, resolve, reject })
        );
    return { calls, write };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
    const clock = manualTimers();
    const writes = manualWrites();
    const states: AutosaveState[] = [];
    const autosave = createAutosave<string>({
        version: 1,
        delayMs: 700,
        write: writes.write,
        onState: (state) => states.push(state),
        timers: clock.timers,
        now: () => 42
    });
    return { autosave, clock, writes, states, last: () => states.at(-1) };
}

test('leaving before the delay saves the waiting edit (signage autosave: flush)', () => {
    const { autosave, clock, writes } = setup();
    autosave.change('renamed');
    expect(writes.calls).toHaveLength(0);
    autosave.flush();
    expect(writes.calls.map((c) => c.value)).toEqual(['renamed']);
    expect(clock.count()).toBe(0);
});

test('a failed save says so and can be tried again (signage autosave: error)', async () => {
    const { autosave, clock, writes, last } = setup();
    autosave.change('a');
    clock.fire();
    expect(last()).toEqual({ kind: 'saving' });
    writes.calls[0]!.reject(new Error('Network down'));
    await settle();
    expect(last()).toEqual({ kind: 'failed', message: 'Network down' });

    autosave.retry();
    expect(writes.calls.map((c) => c.value)).toEqual(['a', 'a']);
    writes.calls[1]!.resolve(2);
    await settle();
    expect(last()).toEqual({ kind: 'saved', at: 42 });
});

test('saves go one at a time, each against the version the last returned (signage autosave: ordering)', async () => {
    const { autosave, clock, writes, last } = setup();
    autosave.change('a');
    clock.fire();
    autosave.change('b');
    clock.fire();
    autosave.change('c');
    clock.fire();
    // Only the first is written while it is under way.
    expect(writes.calls.map((c) => [c.value, c.expected])).toEqual([['a', 1]]);

    writes.calls[0]!.resolve(5);
    await settle();
    // The newest edit goes next, against the version the first write returned.
    expect(writes.calls.map((c) => [c.value, c.expected])).toEqual([
        ['a', 1],
        ['c', 5]
    ]);
    writes.calls[1]!.resolve(6);
    await settle();
    expect(last()).toEqual({ kind: 'saved', at: 42 });
});

test('the server’s refusal of a stale write stops saving and says so (signage autosave: ordering)', async () => {
    const { autosave, clock, writes, last } = setup();
    autosave.change('a');
    clock.fire();
    writes.calls[0]!.reject(new Error(STALE_LOOP_MESSAGE));
    await settle();
    expect(last()).toEqual({ kind: 'stale' });

    // Nothing more is written over the other person's change.
    autosave.change('b');
    clock.fire();
    autosave.retry();
    expect(writes.calls).toHaveLength(1);
});

test('a save that never answers gives up, says so and keeps the newest edit (signage autosave: timeout)', async () => {
    const { autosave, clock, writes, last } = setup();
    autosave.change('a');
    clock.fire();
    expect(last()).toEqual({ kind: 'saving' });
    autosave.change('b');
    clock.fire(SAVE_TIMEOUT_MS);
    expect(writes.calls[0]!.signal.aborted).toBe(true);
    expect(last()).toEqual({ kind: 'failed', message: SAVE_TIMEOUT_MESSAGE });

    // Try again writes the newest edit; the abandoned write's late failure changes nothing.
    autosave.retry();
    expect(writes.calls.map((c) => [c.value, c.expected])).toEqual([
        ['a', 1],
        ['b', 1]
    ]);
    writes.calls[0]!.reject(new Error('aborted'));
    writes.calls[1]!.resolve(2);
    await settle();
    expect(last()).toEqual({ kind: 'saved', at: 42 });
});

test('leaving sends what is waiting in a request that outlives the page (signage autosave: flush)', async () => {
    const { autosave, clock, writes } = setup();
    autosave.change('a');
    clock.fire();
    autosave.change('b');
    // The page goes while the first save is under way: the last edit goes now, keepalive,
    // against the version this editor knows, and the server's version check decides.
    autosave.leave();
    expect(writes.calls.map((c) => [c.value, c.expected, c.keepalive])).toEqual([
        ['a', 1, false],
        ['b', 1, true]
    ]);
    expect(clock.count(SAVE_TIMEOUT_MS)).toBe(1);
});
