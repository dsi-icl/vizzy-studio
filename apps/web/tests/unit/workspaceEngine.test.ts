import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { limits } from '../../src/server/workspace/budget';
import {
    engineBounds,
    engineStatus,
    executionAvailable,
    guestLabel,
    hasRuntimeCapacity,
    isolate,
    programEngineState,
    setContainerEngine,
    type ContainerEngine
} from '../../src/server/workspace/isolate';

/**
 * What the fake engine does with the next `docker run`: never answer, exit 125, start, or start a
 * guest that breaks the runner protocol.
 */
type Behaviour = 'hang' | 'refuse' | 'start' | 'garbage';
/** How a short engine command (`docker ps`, `docker rm -f`) behaves. */
type Command = 'answer' | 'hang' | 'fail';

class FakeGuest extends EventEmitter {
    stdin = new PassThrough();
    stdout = new PassThrough();
    exitCode: number | null = null;
    removed: () => void;
    constructor(behaviour: Behaviour, removed: () => void) {
        super();
        if (behaviour === 'refuse') queueMicrotask(() => this.exit(125));
        if (behaviour === 'garbage') queueMicrotask(() => this.stdout.write('not ready\n'));
        if (behaviour === 'start') {
            queueMicrotask(() => this.stdout.write('ready\n'));
            this.stdin.on('data', () => this.stdout.write('loaded\n'));
        }
        // `docker run --rm` removes a guest that started once it exits; one that never started
        // stays in the Created state.
        this.removed = behaviour === 'start' || behaviour === 'garbage' ? removed : () => {};
    }
    exit(code: number | null) {
        if (this.exitCode !== null) return;
        this.exitCode = code;
        this.removed();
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
        ps: 'hang' as Command,
        rm: 'hang' as Command,
        /** Creation of each new container lands only when the test lands it. */
        createLate: false,
        created: [] as string[],
        createdAt: [] as number[],
        calls: [] as string[][],
        /** Containers present in the engine, by name, with their label (`key=value` or ''). */
        containers: new Map<string, string>(),
        /** Containers whose creation the engine has accepted but not finished. */
        inFlight: new Map<string, string>()
    };
    const engine: ContainerEngine = {
        run(name, label) {
            state.created.push(name);
            state.createdAt.push(Date.now());
            (state.createLate ? state.inFlight : state.containers).set(name, label);
            return new FakeGuest(state.run, () => state.containers.delete(name));
        },
        call(args, timeoutMs) {
            state.calls.push(args);
            const mode = args[0] === 'rm' ? state.rm : state.ps;
            // A hung engine answers nothing; the caller's deadline ends the command.
            if (mode === 'hang')
                return new Promise((resolve) =>
                    setTimeout(() => resolve({ code: null, stdout: '', stderr: '' }), timeoutMs)
                );
            if (mode === 'fail')
                return Promise.resolve({ code: 1, stdout: '', stderr: 'engine error' });
            if (args[0] === 'ps') {
                const label = args[args.indexOf('--filter') + 1]!.replace(/^label=/, '');
                const names = [...state.containers].filter(([, l]) => l === label);
                return Promise.resolve({
                    code: 0,
                    stdout: names.map(([name]) => name + '\n').join(''),
                    stderr: ''
                });
            }
            const name = args.at(-1)!;
            return Promise.resolve(
                state.containers.delete(name)
                    ? { code: 0, stdout: name + '\n', stderr: '' }
                    : { code: 1, stdout: '', stderr: 'Error: No such container: ' + name }
            );
        }
    };
    /** The engine finishes every creation it had accepted. */
    const land = () => {
        for (const [name, label] of state.inFlight) state.containers.set(name, label);
        state.inFlight.clear();
    };
    return { state, engine, land };
}

async function settle() {
    for (let i = 0; i < 50; i++) await Promise.resolve();
}
async function advance(ms: number) {
    jest.advanceTimersByTime(ms);
    await settle();
}
const listings = (calls: string[][]) => calls.filter((c) => c[0] === 'ps').length;
const removals = (calls: string[][]) => calls.filter((c) => c[0] === 'rm');

let fake: ReturnType<typeof fakeEngine>;
// Fresh program names per test, so that a failing test's open guests cannot hold another's pool.
let programs = 0;
let p1: string;
let p2: string;
beforeEach(() => {
    jest.useFakeTimers();
    fake = fakeEngine();
    setContainerEngine(fake.engine);
    p1 = 'program-' + ++programs;
    p2 = 'program-' + ++programs;
});
afterEach(() => {
    setContainerEngine(undefined);
    jest.useRealTimers();
});

/** Stop `p1` with refused starts, then leave the engine down for a while. */
async function stopProgram() {
    fake.state.run = 'refuse';
    for (let i = 0; i < engineBounds.failuresBeforeStop; i++) {
        await assert.rejects(isolate('x', p1), { status: 503 });
        await advance(engineBounds.retryCeilingMs + engineBounds.commandMs);
    }
    expect(engineStatus().stopped.map((s) => s.program)).toEqual([p1]);
}

test('a confirmed program starts guests concurrently up to its pool limit', async () => {
    fake.state.run = 'start';
    const first = await isolate('x', p1, 'backend');
    const guests = await Promise.all(
        Array.from({ length: limits.backend - 1 }, () => isolate('x', p1, 'backend'))
    );
    expect(fake.state.created).toHaveLength(limits.backend);
    // The existing project pool, not the engine gate, refuses the next one.
    await assert.rejects(isolate('x', p1, 'backend'), {
        status: 503,
        message: 'Project backend capacity reached'
    });
    for (const guest of [first, ...guests]) guest.close();
    await settle();
});

test('an unconfirmed program has a bounded number of starts pending', async () => {
    const pending = Array.from({ length: engineBounds.unconfirmedStarts }, () =>
        isolate('x', p1).catch((error: Error) => error)
    );
    await settle();
    expect(hasRuntimeCapacity(p1)).toBe(false);
    for (let i = 0; i < 5; i++)
        await assert.rejects(isolate('x', p1), {
            status: 503,
            message: 'Server code is still starting'
        });
    expect(fake.state.created).toHaveLength(engineBounds.unconfirmedStarts);
    await advance(engineBounds.readyMs.engine);
    for (const result of await Promise.all(pending)) expect(result).toMatchObject({ status: 504 });
});

test('after an engine failure a program has at most one start pending', async () => {
    const first = isolate('x', p1).catch((error: Error) => error);
    await settle();
    await advance(engineBounds.readyMs.engine);
    expect(await first).toMatchObject({ status: 504 });
    // Probing: after the retry delay one start goes out and every other request is refused.
    await advance(engineBounds.retryCeilingMs);
    const probe = isolate('x', p1).catch((error: Error) => error);
    await settle();
    expect(hasRuntimeCapacity(p1)).toBe(false);
    for (let i = 0; i < 5; i++)
        await assert.rejects(isolate('x', p1), {
            status: 503,
            message: 'Container engine is not answering; one start is checking it'
        });
    expect(fake.state.created).toHaveLength(2);
    // Another program is not held back by the probing one.
    const other = isolate('x', p2).catch((error: Error) => error);
    await settle();
    expect(fake.state.created).toHaveLength(3);
    await advance(engineBounds.readyMs.engine);
    expect(await probe).toBeInstanceOf(Error);
    expect(await other).toBeInstanceOf(Error);
});

test('a confirmed probe returns the program to concurrent starts', async () => {
    fake.state.run = 'refuse';
    await assert.rejects(isolate('x', p1), { status: 503 });
    await advance(engineBounds.retryMs);
    fake.state.run = 'start';
    // The probe counts as pending from the moment it is launched.
    const probe = isolate('x', p1);
    await assert.rejects(isolate('x', p1), /one start is checking it/);
    (await probe).close();
    const guests = await Promise.all([isolate('x', p1), isolate('x', p1)]);
    for (const guest of guests) guest.close();
    expect(fake.state.created).toHaveLength(4);
});

test('retries back off per program and engine checks stop growing at the ceiling', async () => {
    fake.state.run = 'refuse';
    await assert.rejects(isolate('x', p1), { status: 503 });
    expect(fake.state.created).toHaveLength(1);
    // First failure: wait retryMs.
    await advance(engineBounds.retryMs - 1);
    await assert.rejects(isolate('x', p1), /retrying shortly/);
    await advance(1);
    await assert.rejects(isolate('x', p1), { status: 503 });
    expect(fake.state.created).toHaveLength(2);
    // Second failure: the wait doubles.
    await advance(engineBounds.retryMs * 2 - 1);
    expect(hasRuntimeCapacity(p1)).toBe(false);
    await advance(1);
    expect(hasRuntimeCapacity(p1)).toBe(true);
    // While the engine stays down its health checks back off to the ceiling and stay there.
    const gaps: number[] = [];
    let last = listings(fake.state.calls);
    let elapsed = 0;
    while (gaps.length < 9) {
        await advance(100);
        elapsed += 100;
        const now = listings(fake.state.calls);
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

test('a program stops after repeated engine failures and resumes only when a probe start is ready', async () => {
    await stopProgram();
    expect(fake.state.created).toHaveLength(engineBounds.failuresBeforeStop);
    expect(engineStatus().stopped).toEqual([
        {
            program: p1,
            reason: 'the container engine refused to start a guest (exit code 125)',
            since: expect.any(Number)
        }
    ]);
    expect(programEngineState(p1)).toMatchObject({ state: 'stopped' });
    // Long past any retry delay the program stays stopped while the engine check fails.
    await advance(engineBounds.retryCeilingMs * 5);
    expect(hasRuntimeCapacity(p1)).toBe(false);
    await assert.rejects(isolate('x', p1), {
        message:
            'Server code stopped on this gateway: the container engine refused to start a guest (exit code 125)'
    });
    expect(fake.state.created).toHaveLength(engineBounds.failuresBeforeStop);
    // A passing check after cleanup permits one probe start but closes nothing by itself.
    fake.state.ps = 'answer';
    fake.state.rm = 'answer';
    await advance(engineBounds.retryCeilingMs + engineBounds.commandMs);
    expect(engineStatus().stranded).toBe(0);
    expect(engineStatus().stopped.map((s) => s.program)).toEqual([p1]);
    expect(hasRuntimeCapacity(p1)).toBe(true);
    // The probe reaches ready: the program closes and starts concurrently again.
    fake.state.run = 'start';
    (await isolate('x', p1)).close();
    expect(engineStatus().stopped).toEqual([]);
    expect(programEngineState(p1)).toBeUndefined();
    const guests = await Promise.all([isolate('x', p1), isolate('x', p1)]);
    for (const guest of guests) guest.close();
    expect(fake.state.created).toHaveLength(engineBounds.failuresBeforeStop + 3);
});

test('a probe permit goes to one start only, and a failed probe keeps the program stopped', async () => {
    await stopProgram();
    fake.state.ps = 'answer';
    fake.state.rm = 'answer';
    await advance(engineBounds.retryCeilingMs + engineBounds.commandMs);
    const before = fake.state.created.length;
    await assert.rejects(isolate('x', p1), { status: 503 });
    await assert.rejects(isolate('x', p1), /stopped on this gateway/);
    expect(fake.state.created).toHaveLength(before + 1);
    expect(engineStatus().stopped.map((s) => s.program)).toEqual([p1]);
});

test('a failed cleanup keeps stopped programs closed even though the engine answers', async () => {
    await stopProgram();
    expect(engineStatus().stranded).toBe(engineBounds.failuresBeforeStop);
    fake.state.ps = 'answer';
    fake.state.rm = 'fail';
    fake.state.run = 'start';
    await advance(engineBounds.retryCeilingMs * 10);
    expect(removals(fake.state.calls).length).toBeGreaterThan(0);
    expect(engineStatus().stranded).toBe(engineBounds.failuresBeforeStop);
    expect(hasRuntimeCapacity(p1)).toBe(false);
    await assert.rejects(isolate('x', p1), /stopped on this gateway/);
    expect(fake.state.created).toHaveLength(engineBounds.failuresBeforeStop);
    // Once removal works the cleanup completes first, then one probe may start.
    fake.state.rm = 'answer';
    await advance(engineBounds.retryCeilingMs + engineBounds.commandMs);
    expect(engineStatus().stranded).toBe(0);
    (await isolate('x', p1)).close();
    expect(engineStatus().stopped).toEqual([]);
});

test('an engine that answers checks but never starts guests collects a bounded number of containers', async () => {
    // The 18 Dec 2026 incident: guests were created but never started for about 40 minutes.
    fake.state.ps = 'answer';
    fake.state.rm = 'answer';
    fake.state.run = 'hang';
    const window = 40 * 60_000;
    const tick = 2_000;
    for (let t = 0; t < window; t += tick) {
        for (const program of [p1, p2]) void isolate('x', program).catch(() => {});
        await advance(tick);
    }
    expect(
        engineStatus()
            .stopped.map((s) => s.program)
            .sort()
    ).toEqual([p1, p2].sort());
    // Each program fails its way to a stop; after that the whole engine gets one probe per check,
    // and checks back off to the ceiling.
    const bound =
        2 * engineBounds.failuresBeforeStop + Math.ceil(window / engineBounds.retryCeilingMs);
    expect(fake.state.created.length).toBeLessThanOrEqual(bound);
    // Every container that never started was removed again, except a probe still pending.
    expect(engineStatus().stranded).toBeLessThanOrEqual(1);
});

test('a guest protocol error is reported to the caller and does not stop the program', async () => {
    fake.state.run = 'garbage';
    fake.state.rm = 'answer';
    for (let i = 0; i < engineBounds.failuresBeforeStop + 2; i++)
        await assert.rejects(isolate('x', p1), { status: 422, message: 'Guest failed to start' });
    await settle();
    expect(fake.state.created).toHaveLength(engineBounds.failuresBeforeStop + 2);
    expect(engineStatus()).toEqual({ stopped: [], retrying: 0, stranded: 0, cannotStart: null });
    // The guests did start, so each is removed straight away.
    expect(removals(fake.state.calls)).toHaveLength(engineBounds.failuresBeforeStop + 2);
});

test('containers that never started are removed once the engine answers, and only those', async () => {
    const pending = isolate('x', p1).catch((error: Error) => error);
    await settle();
    await advance(engineBounds.readyMs.engine);
    expect(await pending).toMatchObject({ status: 504 });
    expect(engineStatus().stranded).toBe(1);
    // No removal is attempted while the engine does not answer its health check.
    await advance(engineBounds.retryCeilingMs * 3);
    expect(fake.state.calls.some((c) => c[0] === 'rm')).toBe(false);
    expect(listings(fake.state.calls)).toBeGreaterThan(0);
    fake.state.ps = 'answer';
    fake.state.rm = 'answer';
    await advance(engineBounds.retryCeilingMs + engineBounds.commandMs);
    expect(removals(fake.state.calls)).toEqual([['rm', '-f', fake.state.created[0]!]]);
    expect(engineStatus().stranded).toBe(0);
});

test('a guest still in creation after its start failed holds back probes until the sweep removes it', async () => {
    // Podman can finish creating a container after its CLI was killed: `rm -f` meanwhile says
    // "no such container", and the container appears later.
    fake.state.createLate = true;
    fake.state.run = 'refuse';
    fake.state.ps = 'answer';
    fake.state.rm = 'answer';
    for (let i = 0; i < engineBounds.failuresBeforeStop; i++) {
        await assert.rejects(isolate('x', p1), { status: 503 });
        await advance(engineBounds.retryMs * 2 ** i);
    }
    expect(engineStatus().stopped.map((s) => s.program)).toEqual([p1]);
    const failedAt = Date.now();
    // The engine answers every check, but the creations have not landed: no probe.
    while (Date.now() - failedAt < engineBounds.createSettleMs / 2) {
        await advance(500);
        expect(hasRuntimeCapacity(p1)).toBe(false);
    }
    expect(listings(fake.state.calls)).toBeGreaterThan(2);
    expect(engineStatus().stranded).toBe(engineBounds.failuresBeforeStop);
    fake.land();
    expect(fake.state.containers.size).toBe(engineBounds.failuresBeforeStop);
    // The next sweep removes them, and only then may a probe start.
    for (let t = 0; t < engineBounds.retryCeilingMs * 2; t += 500) {
        await advance(500);
        if (hasRuntimeCapacity(p1)) expect(fake.state.containers.size).toBe(0);
    }
    expect(fake.state.containers.size).toBe(0);
    expect(
        removals(fake.state.calls)
            .map((c) => c[2])
            .sort()
    ).toEqual([...fake.state.created].sort());
    expect(engineStatus().stranded).toBe(0);
    expect(hasRuntimeCapacity(p1)).toBe(true);
});

test('an engine that answers checks but cannot start guests gets probes at a growing interval', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        fake.state.ps = 'answer';
        fake.state.rm = 'answer';
        fake.state.run = 'hang';
        // The runtime asks for availability every 2 seconds while it is not available.
        const window = 60 * 60_000;
        let checking = false;
        for (let t = 0; t < window; t += 2_000) {
            if (!checking) {
                checking = true;
                void executionAvailable().finally(() => (checking = false));
            }
            await advance(2_000);
        }
        expect(engineStatus().stopped.map((s) => s.program)).toEqual(['availability']);
        // Probes, not health checks, set the pace: each failed probe doubles the next wait.
        const probes = fake.state.createdAt.slice(engineBounds.failuresBeforeStop);
        const wait = (failed: number) =>
            Math.min(engineBounds.probeCeilingMs, engineBounds.probeMs * 2 ** (failed - 1));
        for (let i = 1; i < probes.length; i++)
            expect(probes[i]! - probes[i - 1]!).toBeGreaterThanOrEqual(
                engineBounds.readyMs.engine + wait(i)
            );
        let possible = 1;
        for (let spent = 0; spent + wait(possible) <= window; possible++) spent += wait(possible);
        expect(fake.state.created.length).toBeLessThanOrEqual(
            engineBounds.failuresBeforeStop + possible
        );
        expect(listings(fake.state.calls)).toBeGreaterThan(2 * probes.length);
        // Every guest that never started was removed again.
        expect(fake.state.containers.size).toBeLessThanOrEqual(1);
        // The state is reported for the attention list, and logged once rather than per check.
        expect(engineStatus().cannotStart).toEqual({
            since: expect.any(Number),
            failedProbes: expect.any(Number)
        });
        expect(engineStatus().cannotStart!.failedProbes).toBeGreaterThanOrEqual(probes.length - 1);
        const said = warn.mock.calls.map(([message]) => String(message));
        expect(said.filter((m) => m.includes('answers but cannot start guests'))).toHaveLength(1);
        expect(said.filter((m) => m.includes('resuming'))).toEqual([]);
        // A start that reaches ready ends it.
        fake.state.run = 'start';
        await advance(engineBounds.probeCeilingMs + engineBounds.retryCeilingMs);
        expect(await executionAvailable()).toBe(true);
        expect(engineStatus().cannotStart).toBeNull();
    } finally {
        warn.mockRestore();
    }
});

test("a project's Run page says when the engine answers but cannot start guests", async () => {
    fake.state.ps = 'answer';
    fake.state.rm = 'answer';
    await stopProgram();
    expect(programEngineState(p1)).toMatchObject({ state: 'stopped' });
    // A clean check grants one probe; it fails.
    await advance(engineBounds.retryCeilingMs);
    await assert.rejects(isolate('x', p1), { status: 503 });
    expect(programEngineState(p1)).toEqual({
        state: 'cannot-start',
        reason: 'the container engine refused to start a guest (exit code 125)',
        since: expect.any(Number)
    });
});

test("the sweep removes guests of this gateway's earlier boots and leaves other containers alone", async () => {
    const guestName = () => 'vizzy-dev-guest-' + crypto.randomUUID();
    const earlier = [guestName(), guestName()];
    const foreign = guestName();
    const unlabelled = guestName();
    for (const name of earlier) fake.state.containers.set(name, guestLabel);
    fake.state.containers.set(foreign, 'vizzy.dev-guest=0000000000000000');
    fake.state.containers.set(unlabelled, '');
    fake.state.ps = 'answer';
    fake.state.rm = 'answer';
    fake.state.run = 'start';
    // The first start of this process sweeps; its own open guest is in use and stays.
    const guest = await isolate('x', p1);
    await advance(1);
    expect([...fake.state.containers.keys()].sort()).toEqual(
        [fake.state.created[0]!, foreign, unlabelled].sort()
    );
    expect(
        removals(fake.state.calls)
            .map((c) => c[2])
            .sort()
    ).toEqual(earlier.sort());
    guest.close();
    await settle();
});

test('a reloaded copy of the launcher shares the engine state of the process', async () => {
    // A development server reload evaluates the module again while the earlier copy runs on.
    const path = '../../src/server/workspace/isolate.ts?reload';
    const copy = (await import(path)) as typeof import('../../src/server/workspace/isolate');
    fake.state.ps = 'answer';
    fake.state.rm = 'answer';
    await stopProgram();
    expect(copy.engineStatus().stopped.map((s) => s.program)).toEqual([p1]);
    expect(copy.hasRuntimeCapacity(p1)).toBe(hasRuntimeCapacity(p1));
    // The availability check stays single flight across copies.
    fake.state.run = 'hang';
    const before = fake.state.created.length;
    const checks = [executionAvailable(), copy.executionAvailable(), executionAvailable()];
    await settle();
    expect(fake.state.created).toHaveLength(before + 1);
    await advance(engineBounds.readyMs.engine);
    expect(await Promise.all(checks)).toEqual([false, false, false]);
});
