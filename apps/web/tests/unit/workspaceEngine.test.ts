import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import {
    engineBounds,
    engineStatus,
    hasRuntimeCapacity,
    isolate,
    programEngineState,
    setContainerEngine,
    type ContainerEngine
} from '../../src/server/workspace/isolate';

/** What the fake engine does with the next `docker run`: never answer, exit 125 or start. */
type Behaviour = 'hang' | 'refuse' | 'start';

class FakeGuest extends EventEmitter {
    stdin = new PassThrough();
    stdout = new PassThrough();
    exitCode: number | null = null;
    constructor(behaviour: Behaviour) {
        super();
        if (behaviour === 'refuse') queueMicrotask(() => this.exit(125));
        if (behaviour === 'start') {
            queueMicrotask(() => this.stdout.write('ready\n'));
            this.stdin.on('data', () => this.stdout.write('loaded\n'));
        }
    }
    exit(code: number | null) {
        if (this.exitCode !== null) return;
        this.exitCode = code;
        this.stdout.end();
        this.emit('close', code);
    }
    kill() {
        this.exit(null);
        return true;
    }
}

function fakeEngine() {
    const state = {
        run: 'hang' as Behaviour,
        answers: false,
        created: [] as string[],
        calls: [] as string[][]
    };
    const engine: ContainerEngine = {
        run(name) {
            state.created.push(name);
            return new FakeGuest(state.run);
        },
        call(args, timeoutMs) {
            state.calls.push(args);
            // A hung engine answers nothing; the caller's deadline ends the command.
            return state.answers
                ? Promise.resolve({ code: 0, output: '' })
                : new Promise((resolve) =>
                      setTimeout(() => resolve({ code: null, output: '' }), timeoutMs)
                  );
        }
    };
    return { state, engine };
}

async function settle() {
    for (let i = 0; i < 50; i++) await Promise.resolve();
}
async function advance(ms: number) {
    jest.advanceTimersByTime(ms);
    await settle();
}
const versionChecks = (calls: string[][]) => calls.filter((c) => c[0] === 'version').length;

let fake: ReturnType<typeof fakeEngine>;
beforeEach(() => {
    jest.useFakeTimers();
    fake = fakeEngine();
    setContainerEngine(fake.engine);
});
afterEach(() => {
    setContainerEngine(undefined);
    jest.useRealTimers();
});

test('a program never has more than one container start pending', async () => {
    const first = isolate('x', 'p1').catch((error: Error) => error);
    await settle();
    expect(hasRuntimeCapacity('p1')).toBe(false);
    for (let i = 0; i < 5; i++)
        await assert.rejects(isolate('x', 'p1'), {
            status: 503,
            message: 'Server code is still starting'
        });
    expect(fake.state.created).toHaveLength(1);
    // Another program is not held back by the pending one.
    const other = isolate('x', 'p2').catch((error: Error) => error);
    await settle();
    expect(fake.state.created).toHaveLength(2);
    await advance(engineBounds.readyMs.engine);
    expect(await first).toBeInstanceOf(Error);
    expect(await other).toBeInstanceOf(Error);
});

test('retries back off per program and engine checks stop growing at the ceiling', async () => {
    fake.state.run = 'refuse';
    await assert.rejects(isolate('x', 'p1'), { status: 503 });
    expect(fake.state.created).toHaveLength(1);
    // First failure: wait retryMs.
    await advance(engineBounds.retryMs - 1);
    await assert.rejects(isolate('x', 'p1'), /retrying shortly/);
    await advance(1);
    await assert.rejects(isolate('x', 'p1'), { status: 503 });
    expect(fake.state.created).toHaveLength(2);
    // Second failure: the wait doubles.
    await advance(engineBounds.retryMs * 2 - 1);
    expect(hasRuntimeCapacity('p1')).toBe(false);
    await advance(1);
    expect(hasRuntimeCapacity('p1')).toBe(true);
    // While the engine stays down its health checks back off to the ceiling and stay there.
    const gaps: number[] = [];
    let last = versionChecks(fake.state.calls);
    let elapsed = 0;
    while (gaps.length < 9) {
        await advance(100);
        elapsed += 100;
        const now = versionChecks(fake.state.calls);
        if (now > last) {
            gaps.push(elapsed);
            elapsed = 0;
            last = now;
        }
    }
    // Each gap is the wait before the check plus the check's own deadline.
    const waits = gaps.map((gap) => gap - engineBounds.commandMs);
    for (let i = 2; i < waits.length; i++)
        expect(waits[i]).toBeGreaterThanOrEqual(
            Math.min(waits[i - 1]!, engineBounds.retryCeilingMs)
        );
    expect(waits.at(-1)).toBe(engineBounds.retryCeilingMs);
    expect(waits.at(-2)).toBe(engineBounds.retryCeilingMs);
    expect(Math.max(...waits)).toBe(engineBounds.retryCeilingMs);
});

test('a program stops after repeated engine failures and resumes after a healthy check', async () => {
    fake.state.run = 'refuse';
    for (let i = 0; i < engineBounds.failuresBeforeStop; i++) {
        await assert.rejects(isolate('x', 'p1'), { status: 503 });
        await advance(engineBounds.retryCeilingMs + engineBounds.commandMs);
    }
    expect(fake.state.created).toHaveLength(engineBounds.failuresBeforeStop);
    expect(engineStatus().stopped).toEqual([
        {
            program: 'p1',
            reason: 'the container engine refused to start a guest (exit code 125)',
            since: expect.any(Number)
        }
    ]);
    expect(programEngineState('p1')).toMatchObject({ state: 'stopped' });
    // Long past any retry delay the program stays stopped while the engine check fails.
    await advance(engineBounds.retryCeilingMs * 5);
    expect(hasRuntimeCapacity('p1')).toBe(false);
    await assert.rejects(isolate('x', 'p1'), {
        message:
            'Server code stopped on this gateway: the container engine refused to start a guest (exit code 125)'
    });
    expect(fake.state.created).toHaveLength(engineBounds.failuresBeforeStop);
    // The engine answers its next check: the program starts again.
    fake.state.answers = true;
    fake.state.run = 'start';
    await advance(engineBounds.retryCeilingMs + engineBounds.commandMs);
    expect(engineStatus().stopped).toEqual([]);
    expect(programEngineState('p1')).toBeUndefined();
    const guest = await isolate('x', 'p1');
    guest.close();
    expect(fake.state.created).toHaveLength(engineBounds.failuresBeforeStop + 1);
});

test('containers that never started are removed once the engine answers, and only those', async () => {
    const pending = isolate('x', 'p1').catch((error: Error) => error);
    await settle();
    await advance(engineBounds.readyMs.engine);
    expect(await pending).toMatchObject({ status: 504 });
    expect(engineStatus().stranded).toBe(1);
    // No removal is attempted while the engine does not answer its health check.
    await advance(engineBounds.retryCeilingMs * 3);
    expect(fake.state.calls.some((c) => c[0] === 'rm')).toBe(false);
    expect(versionChecks(fake.state.calls)).toBeGreaterThan(0);
    fake.state.answers = true;
    await advance(engineBounds.retryCeilingMs + engineBounds.commandMs);
    expect(fake.state.calls.filter((c) => c[0] === 'rm')).toEqual([
        ['rm', '-f', fake.state.created[0]!]
    ]);
    expect(engineStatus().stranded).toBe(0);
});
