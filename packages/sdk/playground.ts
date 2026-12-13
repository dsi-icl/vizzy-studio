#!/usr/bin/env bun
import { join, resolve } from 'node:path';
const entry = resolve(process.argv[2] ?? 'project/screen.tsx');
if (!(await Bun.file(entry).exists())) throw Error('Pass a screen or element entry file');
const dir = import.meta.dir;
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
        if (path !== '/bundle') return new Response(null, { status: 404 });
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
                        build.onResolve({ filter: /^@vizzy\/sdk$/ }, () => ({
                            path: join(dir, 'index.js')
                        }));
                        build.onResolve({ filter: /^vizzy:screen$/ }, () => ({
                            path: 'screen',
                            namespace: 'vizzy'
                        }));
                        build.onLoad({ filter: /.*/, namespace: 'vizzy' }, () => ({
                            contents:
                                "import render from 'vizzy:source'; Promise.resolve(render(globalThis.vizzyContext)).then(node=>{if(node)document.body.replaceChildren(node)})",
                            loader: 'js'
                        }));
                        build.onResolve({ filter: /^vizzy:source$/ }, () => ({ path: entry }));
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
