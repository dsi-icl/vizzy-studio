import { afterEach, expect, jest, mock, spyOn, test } from 'bun:test';

import { collectionsStub } from './serverStubs';

// The planner's database. One slideshow is active. Its lease claim succeeds and its plan then
// fails without a real database, which is all this test needs from it.
const events: string[] = [];
let reconciles = 0;
let held: (() => void) | undefined;
const show = { id: 'show-1', targetWallIds: [] };
mock.module('../../src/server/collections', () =>
    collectionsStub({
        dbCol: {
            signageSlideshows: {
                ensureIndexes: async () => {},
                async findActive() {
                    reconciles++;
                    // The test can hold a reconcile in flight.
                    if (held === undefined) return [show];
                    await new Promise<void>((resolve) => (held = resolve));
                    return [show];
                },
                async claimPlanner(_id: string, owner: string) {
                    events.push('claim ' + owner);
                    return { owner, epoch: 1, now: new Date(), until: new Date() };
                },
                async releasePlanner(id: string, owner: string) {
                    events.push('release ' + owner);
                },
                findEnabledByTargetWall: async () => null
            },
            walls: { find: async () => [] }
        }
    })
);

const { processSlots } = await import('../../src/server/processSlot');
const { startSignageRunner } = await import('../../src/server/signageRunner');

async function advance(ms: number) {
    for (let t = 0; t < ms; t += 5) {
        jest.advanceTimersByTime(5);
        for (let i = 0; i < 20; i++) await Promise.resolve();
    }
}

const failures = spyOn(console, 'error').mockImplementation(() => {});
afterEach(() => {
    failures.mockClear();
    jest.useRealTimers();
    delete processSlots.__vizzySignageRunner;
});

test('a reloaded gateway runs one signage planner, started after the earlier one handed back its lease', async () => {
    jest.useFakeTimers();
    const claims = () => events.filter((e) => e.startsWith('claim'));
    const earlier = startSignageRunner();
    await advance(2_000 * 3);
    expect(claims().length).toBeGreaterThan(0);
    const [, owner] = claims()[0]!.split(' ');
    // Starting it again from the same modules keeps the running planner.
    expect(startSignageRunner()).toBe(earlier);

    // A reconcile is in flight when the dev server reloads its modules and starts the runner.
    held = () => {};
    await advance(2_000);
    events.length = 0;
    const path = '../../src/server/signageRunner.ts?reload';
    const copy = (await import(path)) as typeof import('../../src/server/signageRunner');
    const reloaded = copy.startSignageRunner();
    await advance(2_000);
    // The earlier runner still finishes its reconcile; the reloaded one has not started.
    expect(events).toEqual([]);
    const finish = held;
    held = undefined;
    finish();
    await advance(100);
    // It claimed once more, stopped and handed its lease back before the reloaded runner claimed.
    expect(events.slice(0, 2)).toEqual(['claim ' + owner, 'release ' + owner]);
    const next = events[2]?.split(' ')[1];
    expect(next).toBeDefined();
    expect(next).not.toBe(owner);
    await earlier();

    // One loop: one reconcile per poll interval, all by the reloaded runner.
    reconciles = 0;
    events.length = 0;
    await advance(2_000 * 10);
    expect(reconciles).toBeGreaterThanOrEqual(9);
    expect(reconciles).toBeLessThanOrEqual(11);
    expect(new Set(claims().map((e) => e.split(' ')[1]))).toEqual(new Set([next]));

    const stopped = reloaded!();
    await advance(100);
    await stopped;
    reconciles = 0;
    await advance(2_000 * 5);
    expect(reconciles).toBe(0);
});
