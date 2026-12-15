#!/usr/bin/env bun
import { relative, resolve, sep } from 'node:path';

import { preview } from './preview.js';
const file = resolve(process.argv[2] ?? 'project/screen.tsx');
if (!(await Bun.file(file).exists())) throw Error('Pass a screen or element entry file');
const folder = resolve(file, '..');
const nested = ['slides', 'elements'].includes(folder.split(sep).at(-2) ?? '');
const root = resolve(folder, nested ? '../..' : '..');
const { handle, route } = preview({
    root,
    client: undefined,
    entry: relative(root, file).split(sep).join('/'),
    simulate: process.argv.includes('--mock')
        ? false
        : process.argv.includes('--simulate')
          ? true
          : undefined
});
const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    maxRequestBodySize: 2000000,
    async fetch(request, server) {
        const url = new URL(request.url);
        const path = route(url.pathname);
        if (path === null) return new Response(null, { status: 404 });
        const post =
            request.method === 'POST' &&
            path === 'session' &&
            request.headers.get('x-vizzy-preview') === '1';
        if (
            request.headers.get('host') !== '127.0.0.1:' + server.port ||
            (!post && request.method !== 'GET')
        )
            return new Response(null, { status: 403 });
        const response = await handle(
            path,
            url.searchParams,
            post ? await request.text() : undefined
        );
        response.headers.set('cache-control', 'no-store');
        return response;
    }
});
console.log('Vizzy playground ' + server.url.href);
