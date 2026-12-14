#!/usr/bin/env bun
import { realpath } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
const entry = resolve(process.argv[2] ?? 'project/screen.tsx');
if (!(await Bun.file(entry).exists())) throw Error('Pass a screen or element entry file');
const dir = import.meta.dir;
const simulate = process.argv.includes('--simulate');
const root = resolve(entry, '../..');
const controller = join(root, 'project/controller.tsx');
async function mode() {
    const files: string[] = [];
    for await (const file of new Bun.Glob(
        '{assets,vendor,shared,project,elements,slides,server,tasks}/**/*.{ts,tsx,js,jsx,json,glsl,txt,geojson,svg,csv,b64}'
    ).scan(root)) {
        const source = Bun.file(join(root, file));
        files.push(file + ':' + source.lastModified + ':' + source.size);
    }
    return Response.json(
        {
            simulate,
            controller: entry !== controller && (await Bun.file(controller).exists()),
            version: Bun.hash(files.sort().join('|')).toString()
        },
        { headers: { 'cache-control': 'no-store' } }
    );
}
async function simulator() {
    const imports = [
        "import {createSimulation} from 'vizzy:test';",
        "import backend from 'vizzy:backend';"
    ];
    const groups: string[] = [];
    const paths = new Map([
        ['vizzy:test', join(dir, 'testing.js')],
        ['vizzy:backend', join(root, 'server/index.ts')]
    ]);
    for (const group of ['server/functions', 'tasks']) {
        const fields: string[] = [];
        for await (const file of new Bun.Glob(group + '/*.ts').scan(root)) {
            const name = file.replaceAll('\\', '/').split('/').pop()!.slice(0, -3);
            if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) continue;
            const key = 'f' + imports.length;
            paths.set('vizzy:' + key, join(root, file));
            imports.push('import ' + key + " from 'vizzy:" + key + "';");
            fields.push(JSON.stringify(name) + ':' + key);
        }
        groups.push((group === 'tasks' ? 'tasks' : 'functions') + ':{' + fields.join(',') + '}');
    }
    return {
        paths,
        code: `
            ${imports.join('\n')}
            const options={backend,${groups.join(',')}};
            const sim=createSimulation(options);
            const port=globalThis.vizzyPort;
            port.onmessage=async({data})=>{
                const {id,op,args}=data;
                try{
                    if(!['tick','task','call'].includes(op))throw Error('Unknown operation');
                    const result=await sim[op](...args);
                    port.postMessage({id,result,state:sim.publicState()});
                }catch(e){
                    port.postMessage({id,error:String(e)});
                }
            };
            port.postMessage({ready:true,tasks:Object.keys(options.tasks)});
        `
    };
}
const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request, server) {
        if (request.headers.get('host') !== '127.0.0.1:' + server.port || request.method !== 'GET')
            return new Response(null, { status: 403 });
        const path = new URL(request.url).pathname;
        if (path === '/' || path === '/frame')
            return new Response(
                Bun.file(join(dir, path === '/' ? 'playground.html' : 'frame.html'))
            );
        if (path === '/asset') {
            const name = new URL(request.url).searchParams.get('path') ?? '';
            if (
                !/^assets\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(
                    name
                )
            )
                return new Response(null, { status: 404 });
            const full = await realpath(join(root, name)).catch(() => null);
            if (!full || !full.startsWith((await realpath(root)) + sep + 'assets' + sep))
                return new Response(null, { status: 404 });
            const f = Bun.file(full);
            const part = new URL(request.url).searchParams.get('part');
            if (part !== null) {
                const index = Number(part);
                const start = index * 256000;
                if (
                    !Number.isSafeInteger(index) ||
                    index < 0 ||
                    f.size > 8000000 ||
                    (index > 0 && start >= f.size)
                )
                    return new Response(null, { status: 404 });
                const bytes = await f.slice(start, start + 256000).arrayBuffer();
                return Response.json(
                    { data: Buffer.from(bytes).toString('base64'), more: start + 256000 < f.size },
                    { headers: { 'cache-control': 'no-store' } }
                );
            }
            if (f.size > 256000) return new Response(null, { status: 413 });
            return Response.json(await f.text(), { headers: { 'cache-control': 'no-store' } });
        }
        if (path === '/mode') return mode();
        const service = simulate && path === '/service' ? await simulator() : undefined;
        if (!service && path !== '/bundle' && path !== '/controller')
            return new Response(null, { status: 404 });
        const result = await Bun.build({
            entrypoints: ['vizzy:screen'],
            target: 'browser',
            format: 'iife',
            env: 'disable',
            throw: false,
            jsx: { runtime: 'classic', factory: 'h' },
            plugins: [
                {
                    name: 'vizzy',
                    setup(build) {
                        if (service)
                            build.onResolve({ filter: /^vizzy:/ }, ({ path }) =>
                                service.paths.has(path)
                                    ? { path: service.paths.get(path)! }
                                    : undefined
                            );
                        build.onResolve({ filter: /^@vizzy\/sdk$/ }, () => ({
                            path: join(dir, 'index.js')
                        }));
                        build.onResolve({ filter: /^vizzy:screen$/ }, () => ({
                            path: 'screen',
                            namespace: 'vizzy'
                        }));
                        build.onLoad({ filter: /.*/, namespace: 'vizzy' }, () => ({
                            contents:
                                service?.code ??
                                "import render from 'vizzy:source'; Promise.resolve(render(globalThis.vizzyContext)).then(node=>{if(node)document.body.replaceChildren(node)})",
                            loader: 'js'
                        }));
                        build.onResolve({ filter: /^vizzy:source$/ }, () => ({
                            path: path === '/controller' ? controller : entry
                        }));
                    }
                }
            ]
        });
        if (!result.success)
            return new Response(result.logs.map((l) => l.message).join('\n'), { status: 400 });
        return new Response(await result.outputs[0].text(), {
            headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' }
        });
    }
});
console.log('Vizzy playground ' + server.url.href);
