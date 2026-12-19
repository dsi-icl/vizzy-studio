import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

import { exchangeChannel, hello } from '../../../packages/runtime-protocol';
import { guest } from '../../../packages/runtime-protocol/guest';
import {
    executionAvailable,
    invoke,
    isolate,
    hasRuntimeCapacity
} from '../../web/src/server/workspace/isolate';
import { probe } from '../src/deployment';
import { pool, listen, guestArgs } from '../src/supervisor';

function fake() {
    const child = spawn(process.execPath, ['-e', guest], { stdio: ['pipe', 'pipe', 'ignore'] });
    const done = new Promise<void>((resolve) => child.once('close', () => resolve()));
    return {
        ...exchangeChannel(child.stdout, child.stdin, () => {
            child.kill();
        }),
        done
    };
}
test('guest command is constrained and does not mount host paths', () => {
    const args = guestArgs('session', 'image');
    for (const flag of [
        '--network=none',
        '--read-only',
        '--cap-drop=all',
        '--security-opt=no-new-privileges',
        '--pids-limit=48',
        '--memory=256m',
        '--pull=never'
    ])
        expect(args).toContain(flag);
    expect(args.some((x) => x.startsWith('--volume') || x.startsWith('--mount'))).toBeFalse();
});
test('socket sessions preserve state only within a lease, refill and reject overload', async () => {
    const dir = mkdtempSync(tmpdir() + '/vizzy-ipc-');
    const path = dir + '/agent.sock';
    const guests = pool(fake, 2, 1);
    const stop = await listen(path, guests);
    function client() {
        const s = createConnection(path);
        return exchangeChannel(s, s, () => s.destroy());
    }
    async function ready() {
        for (let i = 0; i < 100; i++) {
            guests.replenish();
            if (guests.status().warm === 1) return;
            await delay(20);
        }
        throw Error('no warm slot');
    }
    try {
        await ready();
        expect((await probe(path, true))?.warm).toBe(1);
        const a = client();
        expect(await a.exchange(hello)).toBe('ready');
        const load = JSON.stringify({
            code: 'globalThis.invoke = () => globalThis.counter=(globalThis.counter??0)+1'
        });
        const invoke = JSON.stringify({ args: [] });
        expect(await a.exchange(load)).toBe('loaded');
        expect(await a.exchange(invoke)).toBe('{"result":1}');
        expect(await a.exchange(invoke)).toBe('{"result":2}');
        await ready();
        const b = client();
        expect(await b.exchange(hello)).toBe('ready');
        const traced = JSON.stringify({
            trace: true,
            code: "globalThis.invoke=()=>{console.log('guest');return globalThis.counter=(globalThis.counter??0)+1}"
        });
        expect(await b.exchange(traced)).toBe('loaded');
        expect(JSON.parse(await b.exchange(invoke))).toEqual({ result: 1, logs: ['log guest'] });
        expect(JSON.parse(await b.exchange(invoke))).toEqual({ result: 2, logs: ['log guest'] });
        await assert.rejects(probe(path));
        a.close();
        await ready();
        expect(guests.status().active).toBe(1);
        b.close();
    } finally {
        await stop();
        rmSync(dir, { recursive: true, force: true });
    }
    expect(guests.status().active).toBe(0);
});
test('Studio uses the configured supervisor, preserves full sessions and fails closed on disconnect', async () => {
    const dir = mkdtempSync(tmpdir() + '/vizzy-bridge-');
    const path = dir + '/agent.sock';
    const old = process.env.VIZZY_SUPERVISOR_SOCKET;
    const stop = await listen(path, pool(fake, 1, 1));
    process.env.VIZZY_SUPERVISOR_SOCKET = path;
    try {
        const vm = await isolate('globalThis.invoke=n=>n+1');
        expect(await executionAvailable()).toBeTrue();
        expect(hasRuntimeCapacity()).toBeFalse();
        expect(await vm.invoke(4)).toBe(5);
        vm.close();
        await stop();
        expect(await executionAvailable()).toBeFalse();
        await assert.rejects(invoke('globalThis.invoke=()=>1'), /unavailable/);
    } finally {
        if (old === undefined) delete process.env.VIZZY_SUPERVISOR_SOCKET;
        else process.env.VIZZY_SUPERVISOR_SOCKET = old;
        await stop();
        rmSync(dir, { recursive: true, force: true });
    }
});
