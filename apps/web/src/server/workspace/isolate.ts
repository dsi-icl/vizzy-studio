import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { availableParallelism, totalmem } from 'node:os';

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
const developmentImage =
    typeof __VIZZY_DEV_GUEST_IMAGE__ === 'string' ? __VIZZY_DEV_GUEST_IMAGE__ : undefined;
let running = 0;
let supervisor: { path: string; capacity: number } | undefined;
export function runtimeSlots() {
    const capacity = supervisor?.capacity ?? 16;
    return { capacity, free: Math.max(0, capacity - running) };
}
let previewCount = 0;
export function localUsage(project: string) {
    const slots = runtimeSlots();
    return {
        ...slots,
        previewCapacity: previewCapacity(slots.capacity, availableParallelism(), totalmem()),
        previewCount,
        projectPreview: pool.used(project + ':preview', 'backend'),
        projectProduction: pool.used(project, 'backend')
    };
}
export function hasRuntimeCapacity(project?: string, kind: 'backend' | 'request' = 'request') {
    if (project && !pool.available(project, kind)) return false;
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
export function executionMode() {
    if (process.env.VIZZY_SUPERVISOR_SOCKET) return 'Supervisor';
    if (developmentImage) return 'Development Docker';
    return 'Linux Bubblewrap';
}
async function start(
    maxOutput = 256000,
    project?: string,
    kind: 'backend' | 'request' = 'request'
) {
    if (project && !pool.available(project, kind))
        throw new WorkspaceError('Project ' + kind + ' capacity reached', 503);
    if (!hasRuntimeCapacity(project, kind))
        throw new WorkspaceError('Local runtime capacity reached', 503);
    const socket = process.env.VIZZY_SUPERVISOR_SOCKET;
    const remote = socket ? createConnection(socket) : null;
    const local = executionMode() === 'Development Docker';
    const name = local ? 'vizzy-dev-guest-' + randomUUID() : undefined;
    const child = remote
        ? null
        : name
          ? spawn(
                'docker',
                [
                    'run',
                    '--pull=never',
                    '--rm',
                    '-i',
                    '--name',
                    name,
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
                    developmentImage!,
                    '--no-env-file',
                    '--no-macros',
                    '-e',
                    guest
                ],
                { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }
            )
          : spawn('/usr/bin/systemd-run', command(), {
                cwd: '/',
                env: { PATH: '/usr/bin:/bin', XDG_RUNTIME_DIR: '/run/user/' + process.getuid!() },
                stdio: ['pipe', 'pipe', 'ignore']
            });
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
            if (child?.pid && child.exitCode === null) {
                if (name) {
                    // Killing only the Docker CLI would leave a busy guest behind.
                    spawn('docker', ['rm', '-f', name], { windowsHide: true, stdio: 'ignore' }).on(
                        'error',
                        () => {}
                    );
                }
                child.kill('SIGKILL');
            }
        },
        maxOutput
    );
    child?.once('close', () => channel.close()).on('error', () => channel.close());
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
    if ((await exchange(remote ? hello : undefined, remote || local ? 20000 : 5000)) !== 'ready') {
        channel.close();
        throw unavailable();
    }
    return { exchange, close: () => channel.close() };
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
        const child = await start();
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
    const child = await start(compiler ? maxPacket : limits.input, project, kind);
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
