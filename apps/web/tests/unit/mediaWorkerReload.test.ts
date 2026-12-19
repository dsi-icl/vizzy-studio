import { afterAll, afterEach, expect, jest, mock, test } from 'bun:test';

import { collectionsStub } from './serverStubs';

// The worker's database and job sources. The job signal stream reports when it opens and closes.
const events: string[] = [];
let sweeps = 0;
mock.module('../../src/server/collections', () =>
    collectionsStub({
        dbCol: {},
        collections: {
            jobs: {
                watch() {
                    events.push('watch opened');
                    const stream = {
                        on: () => stream,
                        close: async () => void events.push('watch closed')
                    };
                    return stream;
                }
            }
        }
    })
);
/** Replace some exports of a module for this file, and put the real ones back afterwards. */
async function fake(path: string, exports: Record<string, unknown>) {
    const real = { ...(await import(path)) };
    mock.module(path, () => ({ ...real, ...exports }));
    afterAll(() => {
        mock.module(path, () => real);
    });
}
await fake('../../src/lib/jobs/repo', {
    ensureJobIndexes: async () => {},
    claimNextJob: async () => null,
    markStalledRunningJobs: async () => {
        sweeps++;
    }
});
await fake('../../src/lib/jobs/mediaPool', {
    mediaPool: async () => 'pool',
    adoptJobs: async () => {},
    startWorkerPresence: () => async () => {}
});
await fake('../../src/lib/jobs/mediaResults', { reconcileMedia: async () => {} });
// An image text job is in flight until the worker that started it stops.
await fake('../../src/lib/jobs/imageTextWorker', {
    drainImageTextQueue: (_node: string, signal: AbortSignal) =>
        new Promise<void>((resolve) => {
            if (signal.aborted) return resolve();
            signal.addEventListener('abort', () =>
                setTimeout(() => {
                    events.push('text job settled');
                    resolve();
                }, 50)
            );
        })
});
await fake('../../src/server/libraryMaintenance', {
    startLibraryMaintenance: () => async () => {}
});
await fake('../../src/server/workspace/mediaIndexer', {
    wakeMediaIndexer: () => {},
    stopMediaIndexer: async () => {}
});

const { processSlots } = await import('../../src/server/processSlot');
const { startMediaWorker } = await import('../../src/lib/jobs/mediaWorker');

async function advance(ms: number) {
    for (let t = 0; t < ms; t += 10) {
        jest.advanceTimersByTime(10);
        for (let i = 0; i < 20; i++) await Promise.resolve();
    }
}

afterEach(() => {
    jest.useRealTimers();
    delete processSlots.__vizzyMediaWorker;
});

test('a reloaded gateway runs one media worker, started after the earlier one settled its jobs', async () => {
    jest.useFakeTimers();
    const earlier = await startMediaWorker();
    // Starting it again from the same modules keeps the running worker.
    expect(await startMediaWorker()).toBe(earlier);
    expect(events).toEqual(['watch opened']);

    // The dev server reloads its modules and starts the worker again.
    const path = '../../src/lib/jobs/mediaWorker.ts?reload';
    const copy = (await import(path)) as typeof import('../../src/lib/jobs/mediaWorker');
    const reloading = copy.startMediaWorker();
    await advance(200);
    const reloaded = await reloading;
    // The earlier worker's in-flight job settled and its stream closed before the new one opened.
    expect(events.slice(1, 3).sort()).toEqual(['text job settled', 'watch closed']);
    expect(events.slice(3)).toEqual(['watch opened']);
    await earlier!();

    // One loop: one stalled-job sweep per reaper interval.
    sweeps = 0;
    await advance(10_000 * 10);
    expect(sweeps).toBe(10);

    const stopped = reloaded!();
    await advance(200);
    await stopped;
    sweeps = 0;
    await advance(10_000 * 3);
    expect(sweeps).toBe(0);
});
