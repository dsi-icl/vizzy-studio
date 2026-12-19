import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';

import { createSimulation } from '../../../../packages/sdk/testing.js';
import { manifest, scaffold, kinds } from '../../src/lib/workspace';
import {
    projectPool,
    limits,
    failure,
    previewCapacity,
    validBudget
} from '../../src/server/workspace/budget';
import { compile } from '../../src/server/workspace/build';
import { executionAvailable, invoke, isolate } from '../../src/server/workspace/isolate';
import { WorkspaceError } from '../../src/server/workspace/store';
import { checkPath, validateTree } from '../../src/server/workspace/store';
import { decodeTrace } from '../../src/server/workspace/trace';

test('workspace entries, schedules and file boundaries', () => {
    const files = new Map(
        kinds.map((k) => {
            const f = scaffold(k, 'Demo');
            return [f.path, f.text];
        })
    );
    const config = { sdk: 1 as const, schedules: { Demo: 120 } };
    const entries = manifest(files, config).entries;
    expect(entries).toHaveLength(kinds.length);
    for (const kind of kinds) expect(entries).toContainEqual(expect.objectContaining({ kind }));
    expect(entries).toContainEqual({
        kind: 'service',
        name: 'Demo',
        path: 'server/services/Demo.ts'
    });
    expect(manifest(files).schedules).toEqual({});
    files.delete('tasks/Demo.ts');
    expect(() => manifest(files, config)).toThrow();
    for (const path of ['a/.git/config', 'a/../b', '/tmp', 'a\\b', 'a//b', '.env', 'C:', 'CON.txt'])
        expect(() => checkPath(path)).toThrow();
    expect(() => validateTree(['A', 'a/b'].map((path) => ({ path, hash: '', size: 1 })))).toThrow();
});
test('bundles JSX, functions and shared modules entirely in memory', async () => {
    const f = scaffold('element', 'Hello');
    const files = new Map([
        [f.path, f.text],
        ['shared/math.ts', 'export const add=(a:number,b:number)=>a+b'],
        [
            'server/functions/plus.ts',
            "import {add} from '../../shared/math';export default (n:number)=>add(n,2)"
        ]
    ]);
    if (!(await executionAvailable())) {
        await assert.rejects(compile(files), /unavailable/);
        return;
    }
    const result = await compile(files);
    expect(result.programs.length).toBe(2);
    const code = result.programs.find((p: { name: string }) => p.name === 'plus')!.code;
    expect(await invoke(code, 5)).toBe(7);
    for (const module of ['node:fs', './missing', '/tmp/no', '@repo/db']) {
        await assert.rejects(
            compile(
                new Map([
                    ['server/index.ts', "import x from '" + module + "';export default ()=>x"]
                ])
            )
        );
    }
});
test('isolated Bun has private scratch space, no host environment or host networking and a deadline', async () => {
    if (!(await executionAvailable())) {
        await assert.rejects(isolate('globalThis.invoke=()=>true'), /unavailable/);
        return;
    }
    const host = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('host') });
    const code = `let n=0;globalThis.invoke=async (path,url)=>{
 const fs=await import('node:fs');
 let connected=false;
 try{await fetch(url,{signal:AbortSignal.timeout(1000)});connected=true}catch{}
 fs.writeFileSync('/tmp/scratch','ok');
 return [++n,fs.existsSync(path),!!process.env.PATH,connected,fs.readFileSync('/tmp/scratch','utf8')];
 }`;
    const vm = await isolate(code);
    try {
        expect(await vm.invoke(import.meta.path, host.url.href)).toEqual([
            1,
            false,
            false,
            false,
            'ok'
        ]);
        expect(await vm.invoke(import.meta.path, host.url.href)).toEqual([
            2,
            false,
            false,
            false,
            'ok'
        ]);
        expect(await invoke('globalThis.invoke=async()=>Bun.file("/tmp/scratch").exists()')).toBe(
            false
        );
    } finally {
        vm.close();
        host.stop(true);
    }
    await assert.rejects(invoke('globalThis.invoke=()=>{while(true){}}'), /budget/);
}, 15000);

test('project guest reservations keep short calls independent and release exactly once', () => {
    const pool = projectPool();
    const reservations = Array.from({ length: limits.backend }, () => pool.reserve('a', 'backend'));
    expect(pool.available('a', 'backend')).toBe(false);
    expect(pool.available('b', 'backend')).toBe(true);
    expect(pool.available('a', 'request')).toBe(true);
    expect(() => pool.reserve('a', 'backend')).toThrow(/capacity/);
    reservations[0]();
    reservations[0]();
    pool.reserve('a', 'backend');
    expect(pool.available('a', 'backend')).toBe(false);
    expect(failure(new WorkspaceError('private', 504))).toBe('execution deadline');
    expect(failure(new WorkspaceError('private', 413))).toBe('message size');
    expect(failure(new Error('private'))).toBe('execution failed');
});

test('guest logs are bounded and raw stacks never leave the trace decoder', () => {
    const program = {
        kind: 'function' as const,
        name: 'Demo',
        path: 'server/functions/Demo.ts',
        parameters: undefined,
        storage: undefined,
        code: '',
        map: undefined
    };
    const trace = decodeTrace(program, {
        logs: Array(20).fill('x'.repeat(800)),
        exception: 'oops',
        stack: 'at /host/file.ts:2:6',
        state: 'private'
    });
    expect(trace.logs).toHaveLength(8);
    expect(trace.logs[0]).toHaveLength(400);
    expect(trace).toEqual({ logs: trace.logs, exception: 'oops' });
    expect(decodeTrace(program, { logs: [{}, null, 8] })).toEqual({ logs: [] });
});
test('SDK simulation serializes commands and drops failed writes', async () => {
    const sim = createSimulation({
        backend: (_prev, event) => {
            const store = event.store.collection<number>('demo');
            const old = store.get('count');
            const count = (old?.value ?? 0) + 1;
            store.set('count', count, old?.version ?? null);
            if (event.slide === 'fail') throw Error('abort');
            return { private: 42, public: { count } };
        },
        tasks: { Summary: (event) => event.store.collection<number>('demo').get('count')?.value },
        functions: {
            Report: (_input: unknown, _state: unknown, tasks: { Summary: number }) => tasks.Summary
        }
    });
    await Promise.all([sim.tick(), sim.tick()]);
    await assert.rejects(sim.tick({ slide: 'fail' }), /abort/);
    expect(sim.publicState()).toEqual({ count: 2 });
    expect(await sim.task('Summary')).toBe(2);
    expect(await sim.call('Report')).toBe(2);
    await assert.rejects(sim.call('toString'), /Unknown function/);
});

test('workspace applies independent editing, vendor, data and aggregate byte budgets', () => {
    const entry = (path: string, size: number) => ({ path, size, hash: '' });
    const vendor = entry('vendor/deck.js', 1_500_000);
    const data = entry('assets/coast.json', 8_000_000);
    const source = entry('shared/view.ts', 256_000);
    validateTree([data, source]);
    validateTree([vendor, source, entry('assets/places.json', 7_244_000)]);
    for (const f of [source, data, vendor])
        expect(() => validateTree([{ ...f, size: f.size + 1 }])).toThrow();
    expect(() => validateTree([vendor, data])).toThrow();
    expect(() => validateTree([vendor, source, entry('shared/other.ts', 250_000)])).toThrow();
    expect(() => validateTree([entry('vendor/nested/foo.js', 256_001)])).toThrow();
});

test('component identity survives moving the source and paired controller', () => {
    const slide = scaffold('slide', 'Original');
    const files = new Map([
        ['slides/New/screen.tsx', slide.text],
        ['slides/New/controller.tsx', ''],
        ['elements/New.tsx', scaffold('element', 'Card').text]
    ]);
    expect(
        manifest(files).entries.map((e: { kind: string; name: string }) => e.kind + '/' + e.name)
    ).toEqual(['element/Card', 'controller/Original', 'slide/Original']);
    files.set(slide.path, slide.text);
    expect(() => manifest(files)).toThrow('Duplicate workspace entry');
});

test('preview headroom is bounded by supervisor slots, memory and available CPUs', () => {
    expect(previewCapacity(8, 16, 8 * 2 ** 30)).toBe(6);
    expect(previewCapacity(8, 3, 8 * 2 ** 30)).toBe(3);
    expect(previewCapacity(8, 8, 512 * 2 ** 20)).toBe(2);
    expect(previewCapacity(1, 8, 2 ** 30)).toBe(0);
    expect([0, 1.5, 17, Infinity, '1'].some(validBudget)).toBe(false);
    expect(validBudget(6)).toBe(true);
});
