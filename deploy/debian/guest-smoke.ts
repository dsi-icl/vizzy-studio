import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';

import { launch, listen, pool } from '../../apps/agent/src/supervisor';
import { exchangeChannel, hello } from '../../packages/runtime-protocol';

const dir = mkdtempSync(tmpdir() + '/vizzy-smoke-');
const path = dir + '/agent.sock';
const guests = pool(() => launch('localhost/vizzy-runtime:ci'), 2, 1);
const stop = await listen(path, guests);
try {
    for (let i = 0; i < 2; i++) {
        const socket = createConnection(path);
        const client = exchangeChannel(socket, socket, () => socket.destroy());
        try {
            assert.equal(await client.exchange(hello, 20000), 'ready');
            const code =
                'globalThis.invoke=()=>({count:globalThis.n=(globalThis.n??0)+1,host:!!process.env.SERVER_DATABASE_URL})';
            assert.equal(await client.exchange(JSON.stringify({ code })), 'loaded');
            for (const count of [1, 2]) {
                const line = await client.exchange(JSON.stringify({ args: [] }));
                assert.deepEqual(JSON.parse(line), { result: { count, host: false } });
            }
        } finally {
            client.close();
        }
    }
} finally {
    await stop();
    rmSync(dir, { recursive: true, force: true });
}
