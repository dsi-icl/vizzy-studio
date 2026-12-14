#!/usr/bin/env bun
import { relative, resolve, sep } from 'node:path';

import { preview } from './preview.js';
const file = resolve(process.argv[2] ?? 'project/screen.tsx');
if (!(await Bun.file(file).exists())) throw Error('Pass a screen or element entry file');
const folder = resolve(file, '..');
const nested = ['slides', 'elements'].includes(folder.split(sep).at(-2) ?? '');
const root = resolve(folder, nested ? '../..' : '..');
const { handle } = preview({
    root,
    client: undefined,
    entry: relative(root, file).split(sep).join('/'),
    simulate: process.argv.includes('--simulate')
});
const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request, server) {
        if (request.headers.get('host') !== '127.0.0.1:' + server.port || request.method !== 'GET')
            return new Response(null, { status: 403 });
        const url = new URL(request.url);
        const response = await handle(url.pathname.slice(1), url.searchParams);
        response.headers.set('cache-control', 'no-store');
        return response;
    }
});
console.log('Vizzy playground ' + server.url.href);
