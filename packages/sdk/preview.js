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
        const version = info.size + '-' + info.mtimeMs;
        if (params.has('info'))
            return Response.json({
                source: 'git',
                partSize: 256000,
                name: name.split('/').pop(),
                size: info.size,
                version
            });
        if (params.has('version') && params.get('version') !== version)
            return new Response(null, { status: 409 });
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
    client,
    base = '/',
    shell = true
}) {
    const sessions = new Map();
    let compiled,
        version = 0,
        last;
    const invalidate = () => {
        compiled = undefined;
        version++;
        sessions.clear();
    };
    async function handle(path, params, body) {
        if (path === 'session') {
            const wall = params.get('w') || 'preview';
            if (wall.length > 160) return missing();
            const current = sessions.get(wall) ?? { revision: 0 };
            if (body == null) return Response.json(current);
            if (Buffer.byteLength(body) > 2000000) return new Response(null, { status: 413 });
            let data;
            try {
                data = JSON.parse(body);
            } catch {
                return new Response(null, { status: 400 });
            }
            if (data?.version !== version || data.revision !== current.revision)
                return new Response(null, { status: 409 });
            if (!sessions.has(wall) && sessions.size >= 64)
                return new Response(null, { status: 429 });
            const next = { ...data, revision: current.revision + 1 };
            sessions.set(wall, next);
            return Response.json(next);
        }
        if (path === 'shell.js')
            return new Response(await readFile(join(dir, 'shell.js'), 'utf8'), {
                headers: { 'content-type': 'text/javascript' }
            });

        if (path === '' || path === 'frame') {
            const html = await readFile(join(dir, path ? 'frame.html' : 'playground.html'), 'utf8');
            return new Response(
                path
                    ? html
                    : html.replace(
                          'src="shell.js"',
                          'src="' + encodeURI(base) + '__vizzy/shell.js"'
                      ),
                { headers: { 'content-type': 'text/html; charset=utf-8' } }
            );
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
            return Response.json({ version, client });
        }
        if (!['catalog', 'program', 'service'].includes(path)) return missing();
        try {
            compiled ??= run(
                bun,
                ['--no-env-file', join(dir, 'build-preview.js'), root, entry, String(simulate)],
                { maxBuffer: 16000000, timeout: 30000, windowsHide: true }
            ).then(({ stdout }) => JSON.parse(stdout));
            const { catalog, programs, service } = await compiled;
            if (path === 'catalog') return Response.json(catalog);
            const name = params.get('entry') ?? '';
            const code =
                path === 'service'
                    ? service
                    : Object.hasOwn(programs, name)
                      ? programs[name]
                      : name.startsWith('controller/')
                        ? programs['controller/Project']
                        : null;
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
    function route(path) {
        if (!path.startsWith(base)) return null;
        const local = path.slice(base.length);
        if ((shell && local === '') || /^(wall|controller)\/?$/.test(local)) return '';
        return local.startsWith('__vizzy/') ? local.slice('__vizzy/'.length) : null;
    }
    return { handle, invalidate, route };
}
