import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';

import { manifest, scaffold, kinds } from '../../src/lib/workspace';
import { projectPool, limits, failure } from '../../src/server/workspace/budget';
import { compile } from '../../src/server/workspace/build';
import { executionAvailable, invoke, isolate } from '../../src/server/workspace/isolate';
import { WorkspaceError } from '../../src/server/workspace/store';
import { checkPath, validateTree } from '../../src/server/workspace/store';

test('workspace entries, schedules and file boundaries', () => {
    const files = new Map(
        kinds.map((k) => {
            const f = scaffold(k, 'Demo');
            return [f.path, f.text];
        })
    );
    const config = { sdk: 1 as const, schedules: { Demo: 120 } };
    expect(manifest(files, config).entries).toHaveLength(7);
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
