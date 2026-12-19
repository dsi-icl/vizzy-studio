import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import { createConnection } from 'node:net';
import { availableParallelism, totalmem } from 'node:os';
import type { Readable, Writable } from 'node:stream';

import {
    exchangeChannel,
    hello,
    idleMs,
    maxPacket,
    readStatus,
    type GuestRequest
} from '../../../../../packages/runtime-protocol';
import { guest } from '../../../../../packages/runtime-protocol/guest';
import { limits, projectPool, previewCapacity } from './budget';
import { WorkspaceError } from './store';
import type { Observer } from './trace';

// Only fixed host code is passed on argv. No workspace bytes are sent until
// the limited scope, mount namespace and guest process have all started.
const verifyScope = String.raw`
set -eu
IFS=: read -r hierarchy controllers scope < /proc/self/cgroup
test "$hierarchy" = 0
cd "/sys/fs/cgroup$scope"
test "$(cat memory.max)" -le 268435456
test "$(cat pids.max)" -le 48
read -r quota period < cpu.max
test "$quota" -le "$period"
cd /
exec "$@"
`;
const unavailable = () =>
    new WorkspaceError('Isolated Bun execution unavailable on this gateway', 503);
function command() {
    if (
        process.platform !== 'linux' ||
        typeof Bun === 'undefined' ||
        !['x64', 'arm64'].includes(process.arch) ||
        !process.getuid?.()
    )
        throw unavailable();
    const arm = process.arch === 'arm64';
    const loader = arm ? '/lib/ld-linux-aarch64.so.1' : '/lib64/ld-linux-x86-64.so.2';
    const dir = arm ? '/lib/aarch64-linux-gnu/' : '/lib/x86_64-linux-gnu/';
    const libs = [
        loader,
        ...['libc.so.6', 'libpthread.so.0', 'libdl.so.2', 'libm.so.6'].map((name) => dir + name)
    ];
    return [
        '--user',
        '--scope',
        '--quiet',
        '-p',
        'MemoryMax=256M',
        '-p',
        'MemorySwapMax=0',
        '-p',
        'TasksMax=48',
        '-p',
        'CPUQuota=100%',
        '/bin/sh',
        '-c',
        verifyScope,
        'verify-scope',
        '/usr/bin/bwrap',
        '--unshare-all',
        '--unshare-user',
        '--disable-userns',
        '--clearenv',
        '--new-session',
        '--die-with-parent',
        '--cap-drop',
        'ALL',
        '--ro-bind',
        process.execPath,
        '/bun',
        ...libs.flatMap((path) => ['--ro-bind', path, path]),
        '--proc',
        '/proc',
        '--remount-ro',
        '/proc',
        '--dev-bind',
        '/dev/null',
        '/dev/null',
        '--dev-bind',
        '/dev/urandom',
        '/dev/urandom',
        '--size',
        '8388608',
        '--tmpfs',
        '/tmp',
        '--chdir',
        '/tmp',
        '--remount-ro',
        '/',
        '--setenv',
        'HOME',
        '/tmp',
        '--setenv',
        'TMPDIR',
        '/tmp',
        '/bun',
        '--no-env-file',
        '--no-macros',
        '-e',
        guest
    ];
}

const pool = projectPool();
// Defined only by the managed loopback Vite plugin. Never read from guest input or host environment.
declare const __VIZZY_DEV_GUEST_IMAGE__: string;

/**
 * Bounds of the container launcher. A container engine that stops answering, or answers but
 * cannot start guests, must not collect one created-but-never-started container per request or
 * per check (18 and 19 Dec 2026, docs/DEVELOPMENT.md).
 */
export const engineBounds = {
    /** Wait for `ready` from a container or supervisor guest, and from a local Bubblewrap guest. */
    readyMs: { engine: 20_000, local: 5_000 },
    /** Wait after the first consecutive engine failure; doubles per failure up to the ceiling. */
    retryMs: 1_000,
    retryCeilingMs: 60_000,
    /** Consecutive engine failures after which a program stops creating containers. */
    failuresBeforeStop: 3,
    /**
     * Starts a program may have awaiting `ready` until one of its starts has confirmed since the
     * process began or since its last engine failure.
     */
    unconfirmedStarts: 1,
    /**
     * Wait before the next probe start of a stopped program after a probe failed; doubles per
     * failed probe up to the ceiling. Only a start that reaches `ready` resets it.
     */
    probeMs: 5_000,
    probeCeilingMs: 300_000,
    /**
     * A container whose start failed may still be in creation inside the engine after its CLI
     * exited. Until a listing taken this long after the failure omits it, it counts as present.
     */
    createSettleMs: 30_000,
    /** Deadline of one engine command: the guest listing and each `rm -f`. */
    commandMs: 5_000,
    /** Output kept from one engine command; a longer output counts as a failed command. */
    outputBytes: 65_536
} as const;

/** A guest whose standard input and output carry the runner protocol. */
export type GuestProcess = EventEmitter & {
    stdin: Writable;
    stdout: Readable;
    exitCode: number | null;
    kill(signal: NodeJS.Signals): boolean;
};
/** The container engine CLI, behind a seam so that tests need no Docker. */
export type ContainerEngine = {
    /** `docker run` of the guest image under `name`, carrying the `label` (`key=value`). */
    run(name: string, label: string): GuestProcess;
    /**
     * A short engine command under a deadline. `code` is null on timeout, spawn failure or output
     * longer than `outputBytes`.
     */
    call(
        args: string[],
        timeoutMs: number
    ): Promise<{ code: number | null; stdout: string; stderr: string }>;
};

/**
 * Label of the guests this checkout's development gateway creates, in every boot of it. The
 * health check removes such guests unless this process is using them, and never touches others.
 */
export const guestLabel =
    'vizzy.dev-guest=' + createHash('sha256').update(process.cwd()).digest('hex').slice(0, 16);
const guestName = /^vizzy-dev-guest-[0-9a-f-]{36}$/;

function dockerEngine(image: string): ContainerEngine {
    return {
        run: (name, label) =>
            spawn(
                'docker',
                [
                    'run',
                    '--pull=never',
                    '--rm',
                    '-i',
                    '--name',
                    name,
                    '--label',
                    label,
                    '--network=none',
                    '--read-only',
                    '--cap-drop=ALL',
                    '--security-opt=no-new-privileges',
                    '--user=1000:1000',
                    '--memory=256m',
                    '--memory-swap=256m',
                    '--pids-limit=48',
                    '--cpus=1',
                    '--tmpfs=/tmp:rw,noexec,nosuid,size=8m',
                    '--workdir=/tmp',
                    '--entrypoint=bun',
                    image,
                    '--no-env-file',
                    '--no-macros',
                    '-e',
                    guest
                ],
                { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }
            ),
        call: (args, timeoutMs) =>
            new Promise((resolve) => {
                const child = spawn('docker', args, {
                    stdio: ['ignore', 'pipe', 'pipe'],
                    windowsHide: true
                });
                const output = { stdout: '', stderr: '' };
                let overflow = false;
                for (const stream of ['stdout', 'stderr'] as const)
                    child[stream].setEncoding('utf8').on('data', (text: string) => {
                        output[stream] += text;
                        if (
                            output.stdout.length + output.stderr.length >
                            engineBounds.outputBytes
                        ) {
                            overflow = true;
                            child.kill('SIGKILL');
                        }
                    });
                const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
                child.once('error', () => {
                    clearTimeout(timer);
                    resolve({ code: null, ...output });
                });
                child.once('close', (code) => {
                    clearTimeout(timer);
                    resolve({ code: overflow ? null : code, ...output });
                });
            })
    };
}

/**
 * Engine state per program (a project, its `:preview`, the compiler, gateway calls or the
 * availability check).
 * - Unconfirmed: until one of its starts reaches `ready`, a program may have only
 *   `unconfirmedStarts` starts pending, so a hung engine collects few containers per program.
 * - Confirmed: concurrent starts within the pool and slot limits. The availability check stays
 *   single flight: it is a probe by nature and was the main source of the 18 Dec 2026 pile-up.
 * - Probing: after an engine failure, one start at a time after an exponential retry delay.
 * - Stopped: after `failuresBeforeStop` consecutive failures, no starts except a probe permit.
 *   A passing engine check grants one permit for the whole engine only when its sweep found none
 *   of this gateway's unconfirmed guests left, no unconfirmed start is pending, and the probe
 *   backoff has passed. The backoff doubles per failed probe from `probeMs` to `probeCeilingMs`,
 *   so a check that keeps passing does not re-arm probes by itself. A start that reaches `ready`
 *   resets the backoff, closes its own program and, once the sweep is clean, grants one permit
 *   to every other stopped program. Only a start that reaches `ready` closes a program.
 */
type Breaker = {
    /** Starts awaiting `ready`, or failed and awaiting the engine CLI's exit. */
    pending: number;
    confirmed: boolean;
    failures: number;
    retryAt: number;
    reason?: string;
    since?: number;
    /** One probe start allowed while stopped. */
    permit?: boolean;
};
/**
 * The launcher's engine state. A development server reload evaluates this module again in the
 * same process while earlier copies keep running, so every copy shares this one state through
 * `globalThis`: one breaker per program and one health check per process, not per copy.
 */
type EngineState = {
    engine: ContainerEngine | undefined;
    breakers: Map<string, Breaker>;
    /** Guests of this process whose start is pending or whose exchange is open. Never swept. */
    live: Set<string>;
    /**
     * Guests of this process that failed before `ready`, or whose removal failed, by the time
     * of that failure. They count as present until removed or settled absent.
     */
    unsettled: Map<string, number>;
    /** Guests listed by the last sweep that it could not remove. */
    leftover: Set<string>;
    health: {
        timer: ReturnType<typeof setTimeout> | undefined;
        running: boolean;
        /** Checks since a start last reached `ready`; sets the check interval. */
        failures: number;
        /** A complete sweep ran, so no guest of an earlier boot is left unknown. */
        swept: boolean;
        /** One probe start for any stopped program, granted by a clean check. */
        permit: boolean;
        /** A start reached `ready`: after a clean sweep, give every stopped program one probe. */
        grantAll: boolean;
    };
    /** Failed probes since a start last reached `ready`, and when the next one may start. */
    probe: { failures: number; at: number; since?: number };
};
const stateKey = Symbol.for('vizzy.workspace.containerEngine');
function freshState(engine: ContainerEngine | undefined): EngineState {
    return {
        engine,
        breakers: new Map(),
        live: new Set(),
        unsettled: new Map(),
        leftover: new Set(),
        health: {
            timer: undefined,
            running: false,
            failures: 0,
            swept: false,
            permit: false,
            grantAll: false
        },
        probe: { failures: 0, at: 0 }
    };
}
const shared = globalThis as typeof globalThis & { [stateKey]?: EngineState };
const state = (shared[stateKey] ??= freshState(
    typeof __VIZZY_DEV_GUEST_IMAGE__ === 'string'
        ? dockerEngine(__VIZZY_DEV_GUEST_IMAGE__)
        : undefined
));
const { breakers, live, unsettled, leftover, health, probe } = state;

/** Replace the container engine (tests use a fake). Clears all engine state. */
export function setContainerEngine(next: ContainerEngine | undefined) {
    clearTimeout(health.timer);
    const fresh = freshState(next);
    state.engine = next;
    Object.assign(health, fresh.health);
    Object.assign(probe, fresh.probe, { since: undefined });
    breakers.clear();
    live.clear();
    unsettled.clear();
    leftover.clear();
}
function retryDelay(failures: number) {
    return Math.min(
        engineBounds.retryCeilingMs,
        engineBounds.retryMs * 2 ** Math.max(0, failures - 1)
    );
}
function programKey(project?: string, compiler = false) {
    return project ?? (compiler ? 'compiler' : 'gateway');
}
const singleFlight = new Set(['availability']);
/** Why this program cannot start a container now, or undefined if it can. */
function refusal(key: string) {
    const b = breakers.get(key);
    if (!b) return undefined;
    if (b.reason)
        return !b.pending && (b.permit || health.permit)
            ? undefined
            : 'Server code stopped on this gateway: ' + b.reason;
    if (b.failures) {
        if (b.pending) return 'Container engine is not answering; one start is checking it';
        if (Date.now() < b.retryAt) return 'Container engine is not answering; retrying shortly';
        return undefined;
    }
    const cap = singleFlight.has(key) ? 1 : b.confirmed ? Infinity : engineBounds.unconfirmedStarts;
    return b.pending >= cap ? 'Server code is still starting' : undefined;
}
/** Record a container start for this program; a stopped program spends its probe permit. */
function admitted(key: string, name: string) {
    const b = breakers.get(key) ?? { pending: 0, confirmed: false, failures: 0, retryAt: 0 };
    breakers.set(key, b);
    b.pending++;
    live.add(name);
    if (b.reason) {
        if (b.permit) b.permit = false;
        else health.permit = false;
    }
    // Guests of an earlier boot of this gateway are swept before they can hold a probe back.
    if (!health.swept) scheduleHealth(0);
    return b;
}
function failed(key: string, b: Breaker, reason: string, probing: boolean) {
    b.confirmed = false;
    b.failures++;
    b.retryAt = Date.now() + retryDelay(b.failures);
    if (b.failures >= engineBounds.failuresBeforeStop && !b.reason) {
        b.reason = reason;
        b.since = Date.now();
        console.warn('[Workspace] Stopped creating guests for ' + key + ': ' + reason);
    }
    if (probing) {
        // A probe only starts after a passing engine check, so the engine answers.
        probe.failures++;
        const wait = Math.min(
            engineBounds.probeCeilingMs,
            engineBounds.probeMs * 2 ** (probe.failures - 1)
        );
        probe.at = Date.now() + wait;
        if (probe.since === undefined) {
            probe.since = Date.now();
            console.warn(
                '[Workspace] Container engine answers but cannot start guests: ' +
                    reason +
                    '. Probing again with a growing delay.'
            );
        }
    }
    scheduleHealth(retryDelay(b.failures));
}
function confirmed(key: string, b: Breaker) {
    if (probe.since !== undefined) console.warn('[Workspace] Container engine starts guests again');
    Object.assign(probe, { failures: 0, at: 0, since: undefined });
    // Only the first confirmation after process start or a failure changes engine state, so a
    // busy healthy program cannot hand out probe permits on every start.
    if (b.confirmed) return;
    if (b.reason) console.warn('[Workspace] Container engine answers; resuming ' + key);
    Object.assign(b, {
        confirmed: true,
        failures: 0,
        retryAt: 0,
        reason: undefined,
        permit: false
    });
    health.failures = 0;
    if ([...breakers.values()].some((other) => other.reason)) {
        health.grantAll = true;
        if (!unsettled.size && !leftover.size) grantPermits();
    }
    if (unsettled.size || leftover.size) {
        clearTimeout(health.timer);
        health.timer = undefined;
        scheduleHealth(0);
    }
}
function grantPermits() {
    for (const b of breakers.values()) if (b.reason) b.permit = true;
    health.grantAll = false;
}
function scheduleHealth(delay: number) {
    if (health.timer || health.running) return;
    health.timer = setTimeout(() => void checkEngine(), delay);
    health.timer.unref?.();
}
/**
 * Ask the engine for this gateway's guests and remove every one this process is not using:
 * failed starts, failed removals and guests of an earlier boot. A failed start that the listing
 * omits may still be in creation, so it settles only once a listing taken `createSettleMs` after
 * the failure omits it. Only a clean sweep may grant a probe; the check never closes a program.
 */
async function checkEngine() {
    health.timer = undefined;
    const current = state.engine;
    if (!current) return;
    health.running = true;
    let clean = false;
    try {
        const listedAt = Date.now();
        const listing = await current.call(
            ['ps', '--all', '--filter', 'label=' + guestLabel, '--format', '{{.Names}}'],
            engineBounds.commandMs
        );
        const names = listing.stdout
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);
        if (
            listing.code === 0 &&
            names.every((name) => guestName.test(name)) &&
            current === state.engine
        ) {
            clean = true;
            leftover.clear();
            for (const name of names) {
                if (current !== state.engine) break;
                if (live.has(name)) continue;
                const { code, stderr } = await current.call(
                    ['rm', '-f', name],
                    engineBounds.commandMs
                );
                // Listed, so its creation completed: an absent container was removed.
                if (code === 0 || /no such container/i.test(stderr)) unsettled.delete(name);
                else {
                    clean = false;
                    if (!unsettled.has(name)) leftover.add(name);
                }
            }
            for (const [name, failedAt] of unsettled)
                if (!names.includes(name) && listedAt - failedAt >= engineBounds.createSettleMs)
                    unsettled.delete(name);
            if (unsettled.size) clean = false;
            if (current === state.engine) health.swept = true;
            const pending = [...breakers.values()].some((b) => b.pending && !b.confirmed);
            if (clean && !pending && current === state.engine) {
                if (health.grantAll) grantPermits();
                else if (Date.now() >= probe.at && [...breakers.values()].some((b) => b.reason))
                    health.permit = true;
            }
        }
    } finally {
        if (current === state.engine) {
            health.running = false;
            const open = [...breakers.values()].some((b) => b.reason || b.failures);
            health.failures = clean && !open ? 0 : health.failures + 1;
            if (unsettled.size || leftover.size || open || !health.swept)
                scheduleHealth(retryDelay(health.failures + 1));
        }
    }
}
/** Programs that stopped creating containers, and the engine work still outstanding. */
export function engineStatus() {
    const now = Date.now();
    const entries = [...breakers];
    return {
        stopped: entries
            .filter(([, b]) => b.reason)
            .map(([program, b]) => ({ program, reason: b.reason!, since: b.since! })),
        retrying: entries.filter(([, b]) => !b.reason && b.retryAt > now).length,
        stranded: unsettled.size + leftover.size,
        /** The engine answers its checks but probe starts keep failing. */
        cannotStart:
            probe.since === undefined ? null : { since: probe.since, failedProbes: probe.failures }
    };
}
/** The engine state of a project's server code and preview on this gateway, for its Run page. */
export function programEngineState(project: string) {
    for (const key of [project, project + ':preview']) {
        const b = breakers.get(key);
        if (b?.reason)
            return probe.since === undefined
                ? { state: 'stopped' as const, reason: b.reason, since: b.since! }
                : { state: 'cannot-start' as const, reason: b.reason, since: probe.since };
    }
    const retryAt = Math.max(
        0,
        ...[project, project + ':preview'].map((key) => breakers.get(key)?.retryAt ?? 0)
    );
    return retryAt > Date.now() ? { state: 'retrying' as const, retryAt } : undefined;
}

let running = 0;
let supervisor: { path: string; capacity: number } | undefined;
export function runtimeSlots() {
    const capacity = supervisor?.capacity ?? 16;
    return { capacity, free: Math.max(0, capacity - running) };
}
let previewCount = 0;
export function hasRuntimeCapacity(project?: string, kind: 'backend' | 'request' = 'request') {
    if (project && !pool.available(project, kind)) return false;
    if (project && executionMode() === 'Development Docker' && refusal(project)) return false;
    // Keep a slot for short calls and build jobs even if the backend budget is higher.
    if (kind === 'backend' && runtimeSlots().capacity > 1 && runtimeSlots().free <= 1) return false;
    if (project?.endsWith(':preview')) {
        const slots = runtimeSlots();
        if (
            slots.free <= limits.reserve ||
            previewCount >= previewCapacity(slots.capacity, availableParallelism(), totalmem())
        )
            return false;
    }
    return (
        running <
        (supervisor && supervisor.path === process.env.VIZZY_SUPERVISOR_SOCKET
            ? supervisor.capacity
            : 16)
    );
}
/** No guest was started: capacity or the engine gate refused before one was created. */
export class GuestRefused extends WorkspaceError {
    constructor(message: string) {
        super(message, 503);
    }
}
export function executionMode() {
    if (process.env.VIZZY_SUPERVISOR_SOCKET) return 'Supervisor';
    if (state.engine) return 'Development Docker';
    return 'Linux Bubblewrap';
}
async function start(
    maxOutput = 256000,
    project?: string,
    kind: 'backend' | 'request' = 'request',
    key = programKey(project)
) {
    if (project && !pool.available(project, kind))
        throw new GuestRefused('Project ' + kind + ' capacity reached');
    const socket = process.env.VIZZY_SUPERVISOR_SOCKET;
    const container = executionMode() === 'Development Docker' ? state.engine! : undefined;
    const refused = container && refusal(key);
    if (refused) throw new GuestRefused(refused);
    if (!hasRuntimeCapacity(project, kind))
        throw new GuestRefused('Local runtime capacity reached');
    const remote = socket ? createConnection(socket) : null;
    const name = container ? 'vizzy-dev-guest-' + randomUUID() : undefined;
    const probing = !!(container && breakers.get(key)?.reason);
    const breaker = container && name ? admitted(key, name) : undefined;
    /** The guest answered over stdio, so the engine did start its container. */
    let started = false;
    let settled = false;
    let child: GuestProcess | null;
    try {
        child = remote
            ? null
            : container && name
              ? container.run(name, guestLabel)
              : spawn('/usr/bin/systemd-run', command(), {
                    cwd: '/',
                    env: {
                        PATH: '/usr/bin:/bin',
                        XDG_RUNTIME_DIR: '/run/user/' + process.getuid!()
                    },
                    stdio: ['pipe', 'pipe', 'ignore']
                });
    } catch (error) {
        if (breaker) breaker.pending--;
        if (name) live.delete(name);
        throw error;
    }
    const release = project ? pool.reserve(project, kind) : undefined;
    running++;
    if (project?.endsWith(':preview')) previewCount++;
    let timer: ReturnType<typeof setTimeout>;
    const channel = exchangeChannel(
        remote ?? child!.stdout,
        remote ?? child!.stdin,
        () => {
            running--;
            if (project?.endsWith(':preview')) previewCount--;
            release?.();
            clearTimeout(timer);
            remote?.destroy();
            child?.stdin.destroy();
            child?.stdout.destroy();
            // A guest that never answered stays unsettled until the health check's sweep
            // removes it or settles it absent.
            if (name) {
                live.delete(name);
                if (!started) unsettled.set(name, Date.now());
            }
            if (child && child.exitCode === null) {
                // Killing only the Docker CLI would leave a busy guest behind.
                if (name && started)
                    void container!
                        .call(['rm', '-f', name], engineBounds.commandMs)
                        .then(({ code, stderr }) => {
                            if (code === 0 || /no such container/i.test(stderr)) return;
                            unsettled.set(name, Date.now());
                            scheduleHealth(retryDelay(1));
                        });
                child.kill('SIGKILL');
            }
        },
        maxOutput
    );
    // The start stays in flight until the engine CLI has exited, not only until it timed out.
    const exited = () => {
        if (breaker && !settled) {
            settled = true;
            breaker.pending--;
        }
    };
    child?.once('close', () => {
        exited();
        channel.close();
    });
    child?.on('error', () => {
        exited();
        channel.close();
    });
    async function exchange(packet?: string, timeout?: number) {
        clearTimeout(timer);
        try {
            const response = await channel.exchange(packet, timeout);
            timer = setTimeout(() => channel.close(), idleMs);
            return response;
        } catch (error) {
            channel.close();
            if (error instanceof Error && error.message === 'Runtime deadline exceeded')
                throw new WorkspaceError('Guest exceeded execution budget', 504);
            throw unavailable();
        }
    }
    const readyMs = remote || container ? engineBounds.readyMs.engine : engineBounds.readyMs.local;
    let answer: string | undefined;
    let failure: unknown;
    try {
        answer = await exchange(remote ? hello : undefined, readyMs);
    } catch (error) {
        failure = error;
    }
    if (answer !== undefined) started = true;
    if (breaker && started && !settled) {
        settled = true;
        breaker.pending--;
    }
    if (answer === 'ready') {
        if (breaker) confirmed(key, breaker);
        return { exchange, close: () => channel.close() };
    }
    channel.close();
    // The guest's own protocol error is not an engine failure.
    if (breaker && started) throw new WorkspaceError('Guest failed to start', 422);
    if (breaker) {
        failed(
            key,
            breaker,
            failure instanceof WorkspaceError && failure.status === 504
                ? 'the container engine did not start a guest within ' + readyMs / 1000 + ' seconds'
                : child?.exitCode
                  ? 'the container engine refused to start a guest (exit code ' +
                    child.exitCode +
                    ')'
                  : 'the container engine stopped before the guest was ready',
            probing
        );
    }
    throw failure ?? unavailable();
}

export async function executionAvailable() {
    try {
        // A full pool must still allow the scheduler to renew its existing leases.
        const path = process.env.VIZZY_SUPERVISOR_SOCKET;
        if (path) {
            const socket = createConnection(path);
            const client = exchangeChannel(socket, socket, () => socket.destroy(), 1024);
            try {
                const status = readStatus(await client.exchange(hello + '/status', 2000));
                supervisor = { path, capacity: status.capacity };
                if (status.warm || status.active) return true;
            } finally {
                client.close();
            }
        }
        const child = await start(undefined, undefined, 'request', 'availability');
        child.close();
        return true;
    } catch {
        return false;
    }
}

async function launch(
    code: string,
    compiler: boolean,
    project?: string,
    kind: 'backend' | 'request' = 'request',
    observe?: Observer
) {
    const child = await start(
        compiler ? maxPacket : limits.input,
        project,
        kind,
        programKey(project, compiler)
    );
    try {
        const loaded = await child.exchange(
            JSON.stringify({ code, trace: !!observe } satisfies GuestRequest)
        );
        if (loaded !== 'loaded') {
            if (observe && loaded.startsWith('{')) observe(JSON.parse(loaded));
            throw new WorkspaceError('Guest failed to start', 422);
        }
    } catch (e) {
        child.close();
        throw e;
    }
    return {
        async invoke(...args: unknown[]): Promise<unknown> {
            const packet = JSON.stringify({ args } satisfies GuestRequest);
            if (Buffer.byteLength(packet) > (compiler ? maxPacket : limits.input))
                throw new WorkspaceError('Guest input too large', 413);
            const response = await child.exchange(packet);
            if (!compiler && !observe && Buffer.byteLength(response) > limits.output) {
                child.close();
                throw new WorkspaceError('Guest output too large', 413);
            }
            try {
                const message = JSON.parse(response);
                observe?.(message);
                if (!Object.hasOwn(message, 'result')) throw Error();
                if (
                    observe &&
                    Buffer.byteLength(JSON.stringify({ result: message.result })) > limits.output
                )
                    throw new WorkspaceError('Guest output too large', 413);
                return message.result;
            } catch (error) {
                child.close();
                if (error instanceof WorkspaceError) throw error;
                throw new WorkspaceError('Guest failed or returned an invalid result', 422);
            }
        },
        close: child.close
    };
}
export function isolate(
    code: string,
    project?: string,
    kind: 'backend' | 'request' = 'request',
    observe?: Observer
) {
    return launch(code, false, project, kind, observe);
}
export async function compileGuest(compiler: string, input: unknown) {
    const sandbox = await launch(compiler, true);
    try {
        return await sandbox.invoke(input);
    } finally {
        sandbox.close();
    }
}
export async function invoke(code: string, ...args: unknown[]) {
    return invokeForProject(undefined, code, undefined, ...args);
}
export async function invokeForProject(
    project: string | undefined,
    code: string,
    observe: Observer | undefined,
    ...args: unknown[]
) {
    const sandbox = await isolate(code, project, 'request', observe);
    try {
        return await sandbox.invoke(...args);
    } finally {
        sandbox.close();
    }
}
