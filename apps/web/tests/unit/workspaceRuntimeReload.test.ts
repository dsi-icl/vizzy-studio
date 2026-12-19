import { afterEach, expect, jest, mock, spyOn, test } from 'bun:test';

import { collectionsStub } from './serverStubs';

// The runtime's database: index creation and the snapshot change stream are all it touches
// while the gateway has no cluster.
const events: string[] = [];
let open = 0;
const runs = {
    createIndex: async () => '',
    watch() {
        open++;
        events.push('stream opened');
        const stream = {
            on: () => stream,
            // Closing takes a while, as a real change stream does.
            close: () =>
                new Promise<void>((resolve) =>
                    setTimeout(() => {
                        open--;
                        events.push('stream closed');
                        resolve();
                    }, 50)
                )
        };
        return stream;
    }
};
mock.module('../../src/server/collections', () =>
    collectionsStub({
        collections: {
            workspace: { runs, journal: { createIndex: async () => '' } },
            previewSessions: { createIndex: async () => '' }
        },
        dbCol: {}
    })
);
// Studio's preview channel reaches project access, which needs the real database.
mock.module('../../src/server/workspace/studioBus', () => ({
    announce: () => {},
    coordinate: () => {},
    studioSnapshot: () => {}
}));

const { processSlots } = await import('../../src/server/processSlot');
const { routing } = await import('../../src/server/workspace/routing');
const { startWorkspaceRuntime } = await import('../../src/server/workspace/runtime');

async function advance(ms: number) {
    for (let t = 0; t < ms; t += 10) {
        jest.advanceTimersByTime(10);
        for (let i = 0; i < 20; i++) await Promise.resolve();
    }
}

afterEach(() => {
    jest.useRealTimers();
    delete processSlots.__vizzyWorkspaceRuntime;
});

test('a reloaded gateway runs one workspace runtime, started after the earlier one stopped', async () => {
    jest.useFakeTimers();
    // Without a cluster each pulse of the runtime's loop withdraws its advertisement once.
    const pulses = spyOn(routing, 'advertise');
    const earlier = startWorkspaceRuntime();
    await advance(400 * 5);
    expect(open).toBe(1);
    expect(pulses.mock.calls.length).toBeGreaterThan(0);

    // Starting it again from the same modules keeps the running runtime.
    expect(startWorkspaceRuntime()).toBe(earlier);
    // The dev server reloads its modules and starts the runtime again.
    const path = '../../src/server/workspace/runtime.ts?reload';
    const copy = (await import(path)) as typeof import('../../src/server/workspace/runtime');
    const reloaded = copy.startWorkspaceRuntime();
    await advance(400);
    // The earlier runtime's stop finished, change stream included, before the new one started.
    expect(events).toEqual(['stream opened', 'stream closed', 'stream opened']);
    expect(open).toBe(1);
    await earlier();

    // One loop: one pulse per interval.
    pulses.mockClear();
    await advance(400 * 10);
    expect(pulses).toHaveBeenCalledTimes(10);

    const stopped = reloaded();
    await advance(100);
    await stopped;
    expect(open).toBe(0);
    pulses.mockClear();
    await advance(400 * 5);
    expect(pulses).not.toHaveBeenCalled();
    pulses.mockRestore();
});
