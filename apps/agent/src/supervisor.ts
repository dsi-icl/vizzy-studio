import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { promisify } from 'node:util';

import {
    budgetMs,
    exchangeChannel,
    hello,
    idleMs,
    maxPacket,
    type PoolStatus
} from '../../../packages/runtime-protocol';
import { guest } from '../../../packages/runtime-protocol/guest';

const podman = '/usr/bin/podman';
const label = 'org.vizzy.sandbox=1';
const exec = promisify(execFile);
async function remove(name: string) {
    await exec(podman, ['rm', '--force', '--ignore', '--time=0', name], { timeout: 10000 });
}
const checkLimits = String.raw`
import {readFileSync} from 'node:fs';
const read=name=>readFileSync('/sys/fs/cgroup/'+name,'utf8').trim();
const [quota,period]=read('cpu.max').split(' ').map(Number);
if(!(Number(read('memory.max'))<=268435456 && Number(read('memory.swap.max'))===0 &&
     Number(read('pids.max'))<=48 && quota<=period))process.exit(1);
`;

export function guestArgs(name: string, image: string) {
    return [
        'run',
        '--name',
        name,
        '--label',
        label,
        '--pull=never',
        '--rm',
        '-i',
        '--network=none',
        '--no-hosts',
        '--http-proxy=false',
        '--unsetenv=PATH',
        '--read-only',
        '--read-only-tmpfs=false',
        '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=8388608,mode=1777',
        '--env=HOME=/tmp',
        '--user=1000:1000',
        '--cap-drop=all',
        '--security-opt=no-new-privileges',
        '--memory=256m',
        '--memory-swap=256m',
        '--cpus=1',
        '--pids-limit=48',
        '--log-driver=none',
        image,
        checkLimits + guest
    ];
}

export function launch(image: string) {
    const name = 'vizzy-guest-' + randomUUID();
    const child = spawn(podman, guestArgs(name, image), { stdio: ['pipe', 'pipe', 'pipe'] });
    // Only log bounded Podman diagnostics before the guest receives project data.
    let diagnostic = '';
    let starting = true;
    child.stderr.on('data', (chunk: Buffer) => {
        if (starting && diagnostic.length < 1024) diagnostic += chunk.toString('utf8', 0, 1024);
    });
    child.stdout.once('data', () => {
        starting = false;
    });
    let finish!: () => void;
    const done = new Promise<void>((r) => {
        finish = r;
    });
    const channel = exchangeChannel(child.stdout, child.stdin, () => {
        child.stdin.destroy();
        child.stdout.destroy();
        if (starting && diagnostic)
            console.error('Guest startup failed', JSON.stringify(diagnostic));
        if (child.pid) child.kill('SIGKILL');
        void remove(name)
            .catch(() => {
                console.error('Failed to remove guest', name);
                process.exitCode = 1;
                process.kill(process.pid, 'SIGTERM');
            })
            .finally(finish);
    });
    child.once('error', () => channel.close()).once('close', () => channel.close());
    return { ...channel, done };
}

type Slot = {
    guest: ReturnType<typeof launch>;
    ready: Promise<boolean>;
    assigned: boolean;
    started: boolean;
};

export function pool(create: () => ReturnType<typeof launch>, capacity = 8, warm = 2) {
    if (
        !Number.isInteger(capacity) ||
        capacity < 1 ||
        capacity > 16 ||
        !Number.isInteger(warm) ||
        warm < 0 ||
        warm > capacity
    )
        throw Error('Invalid supervisor capacity');
    const slots = new Set<Slot>();
    let stopped = false;
    function add() {
        const instance = create();
        const slot: Slot = {
            guest: instance,
            started: false,
            assigned: false,
            ready: Promise.resolve(false)
        };
        slots.add(slot);
        slot.ready = instance
            .exchange(undefined, 15000)
            .then((line) => {
                if (line !== 'ready') throw Error('Bad guest handshake');
                slot.started = true;
                return true;
            })
            .catch(() => {
                instance.close();
                return false;
            });
        void instance.done.then(() => slots.delete(slot));
        return slot;
    }
    function replenish() {
        if (stopped) return;
        const missing = warm - [...slots].filter((s) => !s.assigned).length;
        for (let i = 0; i < missing && slots.size < capacity; i++) add();
    }
    function status(): PoolStatus {
        const list = [...slots];
        return {
            capacity,
            warm: list.filter((s) => s.started && !s.assigned).length,
            active: list.filter((s) => s.assigned).length,
            starting: list.filter((s) => !s.started && !s.assigned).length
        };
    }
    function take() {
        if (stopped) return;
        const slot =
            [...slots].find((s) => !s.assigned && s.started) ??
            [...slots].find((s) => !s.assigned) ??
            (slots.size < capacity ? add() : undefined);
        if (slot) slot.assigned = true;
        return slot;
    }
    async function stop() {
        stopped = true;
        for (const slot of slots) slot.guest.close();
        await Promise.all([...slots].map((s) => s.guest.done));
    }
    return { replenish, status, take, stop };
}

async function serve(socket: Socket, guests: ReturnType<typeof pool>) {
    let slot: Slot | undefined;
    const channel = exchangeChannel(socket, socket, () => {
        socket.destroy();
        slot?.guest.close();
    });
    try {
        const request = await channel.exchange(undefined, 2000);
        if (request === hello + '/status') {
            socket.end(JSON.stringify(guests.status()) + '\n');
            return;
        }
        if (request !== hello || !(slot = guests.take())) throw Error('Unavailable');
        void slot.guest.done.then(() => channel.close());
        if (!(await slot.ready) || socket.destroyed) throw Error('Guest unavailable');
        let response = 'ready';
        while (true) {
            const packet = await channel.exchange(response, idleMs);
            if (Buffer.byteLength(packet) > maxPacket) throw Error('Packet too large');
            // Studio owns the request deadline. Leave time for its disconnect to reach us
            // before the independent supervisor watchdog tears down the transport.
            response = await slot.guest.exchange(packet, budgetMs + 1000);
        }
    } catch {
        channel.close();
    }
}

export async function listen(path: string, guests: ReturnType<typeof pool>) {
    rmSync(path, { force: true });
    const server = createServer((socket) => void serve(socket, guests));
    server.maxConnections = 32;
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(path, () => {
            server.off('error', reject);
            resolve();
        });
    });
    // Only Studio mounts this directory. Its container UID is mapped to a subordinate host UID.
    chmodSync(path, 0o666);
    const interval = setInterval(guests.replenish, 2000);
    guests.replenish();
    return async () => {
        clearInterval(interval);
        server.close();
        await guests.stop();
        rmSync(path, { force: true });
    };
}

export async function supervise(home: string, image: string, capacity: number, warm: number) {
    if (!/^ghcr\.io\/[a-z0-9._-]+\/vizzy-runtime@sha256:[0-9a-f]{64}$/.test(image))
        throw Error('Expected a pinned runtime image');
    await exec(podman, ['rm', '--force', '--ignore', '--time=0', '--filter', 'label=' + label]);
    const dir = home + '/ipc';
    mkdirSync(dir, { recursive: true });
    chmodSync(dir, 0o711);
    const guests = pool(() => launch(image), capacity, warm);
    const stop = await listen(dir + '/agent.sock', guests);
    let closing = false;
    const shutdown = () => {
        if (!closing) {
            closing = true;
            void stop();
        }
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
