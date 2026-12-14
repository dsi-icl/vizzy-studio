import { execFile } from 'node:child_process';
import { readdir, readFile, realpath, stat, open } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
const dir = fileURLToPath(new URL('.', import.meta.url));
const run = promisify(execFile);
export const folders = [
    'project',
    'server',
    'elements',
    'slides',
    'tasks',
    'assets',
    'vendor',
    'shared'
];
export async function workspaceFiles(root) {
    const files = [];
    async function visit(folder) {
        const children = await readdir(join(root, folder), { withFileTypes: true });
        for (const child of children) {
            const path = folder + '/' + child.name;
            if (child.isDirectory()) {
                await visit(path);
                continue;
            }
            if (!child.isFile()) continue;
            const { size, mtimeMs } = await stat(join(root, path));
            files.push({ path, size, mtimeMs });
        }
    }
    for (const child of await readdir(root, { withFileTypes: true })) {
        if (child.isDirectory() && folders.includes(child.name)) await visit(child.name);
    }
    return files;
}
const missing = () => new Response(null, { status: 404 });
async function asset(root, params) {
    const name = params.get('path') ?? '';
    if (!/^assets\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(name))
        return missing();
    const full = await realpath(join(root, name)).catch(() => null);
    if (!full || !full.startsWith(join(await realpath(root), 'assets') + sep)) return missing();
    const f = await open(full, 'r');
    try {
        const info = await f.stat();
        const part = params.get('part');
        const index = Number(part),
            start = index * 256000;
        if (
            !info.isFile() ||
            !Number.isSafeInteger(index) ||
            index < 0 ||
            info.size > 8000000 ||
            (index > 0 && start >= info.size)
        )
            return missing();
        if (part === null)
            return info.size > 256000
                ? new Response(null, { status: 413 })
                : Response.json(await f.readFile('utf8'));
        const buffer = Buffer.alloc(Math.min(256000, info.size - start));
        let pos = 0;
        while (pos < buffer.length) {
            const { bytesRead } = await f.read(buffer, pos, buffer.length - pos, start + pos);
            if (!bytesRead) return missing();
            pos += bytesRead;
        }
        return Response.json({
            data: buffer.toString('base64'),
            more: start + buffer.length < info.size
        });
    } finally {
        await f.close();
    }
}
export function preview({
    root,
    entry,
    simulate,
    bun = process.versions.bun ? process.execPath : 'bun',
    client
}) {
    let compiled,
        version = 0,
        last;
    const invalidate = () => {
        compiled = undefined;
        version++;
    };
    async function handle(path, params) {
        if (path === '' || path === 'frame') {
            const html = await readFile(join(dir, path ? 'frame.html' : 'playground.html'), 'utf8');
            return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        if (path === 'asset') return asset(root, params);
        if (path === 'mode') {
            if (!client) {
                const next = JSON.stringify(await workspaceFiles(root));
                if (last !== next) {
                    last = next;
                    invalidate();
                }
            }
            return Response.json({
                version,
                client,
                simulate,
                controller:
                    entry !== 'project/controller.tsx' &&
                    (await stat(join(root, 'project/controller.tsx')).then(
                        (s) => s.isFile(),
                        () => false
                    ))
            });
        }
        if (!['bundle', 'controller', 'service'].includes(path)) return missing();
        try {
            compiled ??= run(
                bun,
                ['--no-env-file', join(dir, 'build-preview.js'), root, entry, String(simulate)],
                { maxBuffer: 16000000, timeout: 30000, windowsHide: true }
            ).then(({ stdout }) => JSON.parse(stdout));
            const code = (await compiled)[path];
            return code ? new Response(code) : missing();
        } catch (e) {
            compiled = undefined;
            return new Response(
                e.code === 'ENOENT'
                    ? 'Install Bun or set the bun option in vizzy().'
                    : e.stderr || e.message,
                { status: 400 }
            );
        }
    }
    return { handle, invalidate };
}
