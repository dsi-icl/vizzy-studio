import assert from 'node:assert/strict';

import { chromium } from 'playwright';

const fronts = ['http://localhost:29488', 'http://localhost:29489'];
const browser = await chromium.launch();
try {
    for (const origin of fronts) {
        const context = await browser.newContext({
            storageState: 'apps/web/tests/.auth/user_admin.json'
        });
        const page = await context.newPage();
        await page.goto(origin + '/api/ready');
        const nodes = await page.evaluate(async () => {
            const results = [];
            for (let i = 0; i < 6; i++) {
                const response = await fetch('/api/ready', { cache: 'no-store' });
                if (!response.ok) throw Error('Unready gateway');
                results.push(response.headers.get('x-test-node'));
            }
            return results;
        });
        assert.deepEqual(new Set(nodes), new Set(['a', 'b']));
        assert(nodes.every((node, i) => !i || node !== nodes[i - 1]));
        console.log('PASS HTTP round robin', origin, nodes.join(''));
        await context.close();
    }
    if (!process.argv.includes('--rejoined')) {
        const pages = await Promise.all(
            fronts.map(async (origin) => {
                const page = await browser.newPage({
                    storageState: 'apps/web/tests/.auth/user_admin.json'
                });
                await page.goto(origin + '/api/ready');
                return page;
            })
        );
        const request = process.env.VIZZY_TEST_DRAIN_REQUEST!;
        await Promise.all(
            pages.map((page) =>
                page.exposeFunction('requestDrain', () => Bun.write(request, 'ready'))
            )
        );
        // Both listeners independently alternate upgrades. Establish the four sessions
        // before retiring A so that exactly one socket per listener must reconnect.
        const ready = new Set<number>();
        await Promise.all(
            pages.map((page, i) =>
                page.exposeFunction('bothReady', () => {
                    ready.add(i);
                    return ready.size === 2;
                })
            )
        );
        await Promise.all(
            pages.map(async (page, index) => {
                const codes = await page.evaluate(async (index) => {
                    const hooks = window as unknown as {
                        bothReady(): Promise<boolean>;
                        requestDrain(): Promise<void>;
                    };
                    function connect() {
                        return new Promise<WebSocket>((resolve, reject) => {
                            const socket = new WebSocket('ws://' + location.host + '/bus');
                            const timer = setTimeout(() => reject(Error('Clock timeout')), 7500);
                            socket.binaryType = 'arraybuffer';
                            socket.onopen = () =>
                                socket.send(JSON.stringify({ type: 'hello', specimen: 'editor' }));
                            socket.onmessage = (e) => {
                                if (typeof e.data === 'string') {
                                    if (JSON.parse(e.data).type === 'hello_authenticated') {
                                        const ping = new DataView(new ArrayBuffer(9));
                                        ping.setUint8(0, 8);
                                        ping.setFloat64(1, Date.now(), true);
                                        socket.send(ping.buffer);
                                    }
                                } else if (new DataView(e.data).getUint8(0) === 9) {
                                    clearTimeout(timer);
                                    resolve(socket);
                                }
                            };
                        });
                    }
                    const sockets = [await connect(), await connect()];
                    const closed = Promise.race(
                        sockets.map(
                            (socket) =>
                                new Promise<number>((resolve) => {
                                    socket.onclose = (e) => resolve(e.code);
                                })
                        )
                    );
                    const until = Date.now() + 12000;
                    while (!(await hooks.bothReady())) {
                        if (Date.now() > until) throw Error('Other listener failed to connect');
                        await new Promise((r) => setTimeout(r, 50));
                    }
                    if (index === 0) await hooks.requestDrain();
                    const code = await Promise.race([
                        closed,
                        new Promise<never>((_, reject) =>
                            setTimeout(() => reject(Error('Drain timeout')), 15000)
                        )
                    ]);
                    const resumed = await connect();
                    const result = {
                        code,
                        live: sockets.filter((s) => s.readyState === WebSocket.OPEN).length,
                        node: (await fetch('/api/ready')).headers.get('x-test-node')
                    };
                    resumed.close();
                    for (const s of sockets) s.close();
                    return result;
                }, index);
                assert.deepEqual(codes, { code: 1012, live: 1, node: 'b' });
                console.log(
                    'PASS authenticated WebSocket retirement and same-origin reconnect',
                    fronts[index]
                );
            })
        );
    }
} finally {
    await browser.close();
}
