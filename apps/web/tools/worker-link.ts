import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createConnection, createServer, type Socket } from 'node:net';

// Give each worker a separate loopback path to the same disposable replica.
// Only this worker loses storage access. Peer sockets and the observer stay live.
export async function workerLink(database: URL) {
    assert.equal(database.searchParams.get('directConnection'), 'true');
    assert.ok(['localhost', '127.0.0.1'].includes(database.hostname));
    let offline = false;
    const clients = new Set<Socket>();
    const server = createServer((client) => {
        if (offline) {
            client.destroy();
            return;
        }
        const upstream = createConnection({
            host: database.hostname,
            port: Number(database.port) || 27017
        });
        clients.add(client);
        function close() {
            clients.delete(client);
            client.destroy();
            upstream.destroy();
        }
        for (const s of [client, upstream]) {
            s.on('error', close);
            s.on('close', close);
        }
        client.pipe(upstream).pipe(client);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address !== 'string');
    const url = new URL(database);
    url.hostname = '127.0.0.1';
    url.port = String(address.port);
    return {
        url: url.href,
        cut() {
            offline = true;
            for (const s of clients) s.destroy();
        },
        heal() {
            offline = false;
        },
        close() {
            server.close();
            for (const s of clients) s.destroy();
        }
    };
}
