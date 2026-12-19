import { afterEach, beforeEach, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import type { Collection } from 'mongodb';

import { limits } from '../../src/server/workspace/budget';
import { isolate, setContainerEngine } from '../../src/server/workspace/isolate';
import { scheduler, type Release, type Run } from '../../src/server/workspace/runs';
import type { Repository } from '../../src/server/workspace/store';

/** A guest that starts and loads any program, and stays open until closed. */
class Guest extends EventEmitter {
    stdin = new PassThrough();
    stdout = new PassThrough();
    exitCode: number | null = null;
    constructor() {
        super();
        queueMicrotask(() => this.stdout.write('ready\n'));
        this.stdin.on('data', () => this.stdout.write('loaded\n'));
    }
    kill() {
        if (this.exitCode === null) {
            this.exitCode = 0;
            this.stdout.end();
            this.emit('close', 0);
        }
        return true;
    }
}

const project = 'task-capacity-race';
const release = {
    _id: 'r1',
    project,
    artifact: 'bundle',
    tasks: ['Bound'],
    boundTasks: ['Bound']
} as unknown as Release;
const repo = {
    id: project,
    read: async () =>
        Buffer.from(
            JSON.stringify({
                programs: [{ kind: 'task', name: 'Bound', code: 'export default () => 1' }],
                schedules: { Bound: 60 }
            })
        )
} as unknown as Repository;

let others: Awaited<ReturnType<typeof isolate>>[] = [];
beforeEach(() => {
    setContainerEngine({
        run: () => new Guest(),
        call: async () => ({ code: 0, stdout: '', stderr: '' })
    });
});
afterEach(() => {
    for (const guest of others) guest.close();
    others = [];
    setContainerEngine(undefined);
});

test('a task that loses the project capacity after claiming keeps its schedule', async () => {
    const writes: unknown[] = [];
    const runs = {
        // The claim succeeds. While it is in flight, other tasks of the project take every
        // request slot, as the scheduler's concurrent steps do after its capacity check.
        async findOneAndUpdate(_filter: unknown, pipeline: unknown) {
            for (let i = 0; i < limits.request; i++) others.push(await isolate('x', project));
            const merged = (
                pipeline as {
                    $replaceWith: { $cond: [unknown, { $mergeObjects: [unknown, Run] }] };
                }[]
            )[0]!.$replaceWith.$cond[1].$mergeObjects[1];
            return { _id: 'r1:task:Bound', state: '1', attempt: merged.attempt, owner: 'gateway' };
        },
        async updateOne(_filter: unknown, update: unknown) {
            writes.push(update);
            return { matchedCount: 1 };
        }
    } as unknown as Collection<Run>;

    await scheduler(runs, 'gateway').step(repo, release, 'task', 'Bound');

    // No guest ran it, so it is neither a failure nor postponed by the 30 s failure retry:
    // the run is handed back with its due time untouched for the next scheduler pulse.
    const sets = writes.map((w) => JSON.stringify(w));
    expect(sets.some((w) => w.includes('"error":true'))).toBe(false);
    expect(sets.some((w) => w.includes('"due"'))).toBe(false);
    expect(writes).toContainEqual({
        $set: { until: new Date(0), attempt: expect.any(String) }
    });
});
