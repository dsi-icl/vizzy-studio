import { expect, test } from 'bun:test';
import { rejects } from 'node:assert/strict';

import { visibleTile } from '../../src/lib/visibleTile';

test('visible tile GET retries one connection failure with the original signal', async () => {
    const signal = new AbortController().signal;
    let attempts = 0;
    const response = await visibleTile('/test', signal, undefined, async (_, init) => {
        expect(init.signal).toBe(signal);
        if (++attempts === 1) throw new TypeError('connection refused');
        return new Response('ok');
    });
    expect(attempts).toBe(2);
    expect(await response.text()).toBe('ok');
});
test('visible tile GET respects denial and cancellation during backoff', async () => {
    const controller = new AbortController();
    let requests = 0;
    const response = await visibleTile('/test', controller.signal, undefined, async () => {
        requests++;
        return new Response(null, { status: 403 });
    });
    expect(response.status).toBe(403);
    await rejects(
        visibleTile(
            '/test',
            controller.signal,
            () => controller.abort(),
            async () => {
                requests++;
                throw new TypeError('connection refused');
            }
        ),
        { name: 'AbortError' }
    );
    expect(requests).toBe(2);
});
test('a second failed connection is reported', async () => {
    let requests = 0;
    await rejects(
        visibleTile('/test', new AbortController().signal, undefined, async () => {
            requests++;
            throw new TypeError('offline');
        }),
        /offline/
    );
    expect(requests).toBe(2);
});
