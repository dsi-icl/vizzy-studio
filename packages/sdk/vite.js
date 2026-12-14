import { resolve, join, relative, sep } from 'node:path';

import { folders, preview } from './preview.js';

export function vizzy(options = {}) {
    return {
        name: 'vizzy:playground',
        apply: 'serve',
        configureServer(server) {
            const root = resolve(server.config.root, options.root ?? '.');
            const entry = options.entry ?? 'project/screen.tsx';
            const base = server.config.base;
            const prefix = base + '__vizzy/';
            const { handle, invalidate, route } = preview({
                root,
                entry,
                simulate: options.simulate,
                base,
                shell: options.shell,
                bun: options.bun,
                client: server.config.server.hmr === false ? undefined : base + '@vite/client'
            });
            const change = (event, file) => {
                if (
                    !['change', 'add', 'unlink'].includes(event) ||
                    !folders.includes(relative(root, file).split(sep)[0])
                )
                    return;
                invalidate();
                server.ws.send({ type: 'custom', event: 'vizzy:changed', data: {} });
            };
            server.watcher.add(folders.map((folder) => join(root, folder)));
            server.watcher.on('all', change);
            server.httpServer?.once('close', () => server.watcher.off('all', change));
            server.middlewares.use(async (req, res, next) => {
                const path = req.url?.split('?')[0];
                const target = route(path ?? '');
                if (path !== prefix.slice(0, -1) && target === null) return next();
                const post =
                    req.method === 'POST' &&
                    target === 'session' &&
                    req.headers['x-vizzy-preview'] === '1';
                const local = ['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(
                    req.socket.remoteAddress
                );
                if (
                    !local ||
                    !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? '') ||
                    (req.method !== 'GET' && !post)
                ) {
                    res.writeHead(403).end();
                    return;
                }
                if (path === prefix.slice(0, -1)) {
                    res.writeHead(302, { Location: prefix }).end();
                    return;
                }
                try {
                    let body;
                    if (post) {
                        const chunks = [];
                        let length = 0;
                        for await (const chunk of req) {
                            if ((length += chunk.length) > 2000000) {
                                res.writeHead(413).end();
                                return;
                            }
                            chunks.push(chunk);
                        }
                        body = Buffer.concat(chunks).toString();
                    }
                    const response = await handle(
                        target,
                        new URL(req.url, 'http://localhost').searchParams,
                        body
                    );
                    res.writeHead(response.status, {
                        'Content-Type': response.headers.get('content-type') ?? 'text/plain',
                        'Cache-Control': 'no-store'
                    });
                    res.end(Buffer.from(await response.arrayBuffer()));
                } catch (err) {
                    next(err);
                }
            });
        }
    };
}
