import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import { createTileCache, type TilePriority } from '~/lib/tileCache';

const maxHints = 4096;
const maxBytes = 2 * 1024 * 1024;
const sign = (secret: string, ...fields: string[]) =>
    createHmac('sha256', secret)
        .update(JSON.stringify(['vizzy-tile-v1', ...fields]))
        .digest();
function valid(signature: string | null, expected: Buffer) {
    if (!signature || !/^([0-9a-f]{64})$/.test(signature)) return false;
    return timingSafeEqual(Buffer.from(signature, 'hex'), expected);
}

// The mesh carries small availability hints only. A cache miss never broadcasts
// a lookup or asks another node to load from storage.
export function createPeerTiles(options: {
    boot: string;
    secret: string;
    namespace: string;
    endpoint: (boot: string) => string | undefined;
    announce: (ids: string[], to?: string) => void;
}) {
    const { boot, secret, namespace } = options;
    const local = new Map<string, string>();
    const remote = new Map<string, { peer: string; at: number }>();
    const batch = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pulling = 0;
    const traffic = { peerAttempts: 0, peerHits: 0, peerBytes: 0, servedBytes: 0 };
    const idFor = (key: string) =>
        createHash('sha256')
            .update(JSON.stringify([namespace, key]))
            .digest('hex');
    const cache = createTileCache({
        stored(key) {
            const id = idFor(key);
            local.delete(id);
            local.set(id, key);
            if (local.size > maxHints) local.delete(local.keys().next().value!);
            batch.add(id);
            timer ??= setTimeout(() => {
                timer = undefined;
                const ids = [...batch];
                batch.clear();
                for (let i = 0; i < ids.length; i += 128) options.announce(ids.slice(i, i + 128));
            }, 50);
        }
    });
    function learn(peer: string, ids: string[]) {
        for (const id of ids) {
            remote.delete(id);
            remote.set(id, { peer, at: performance.now() });
            if (remote.size > maxHints) remote.delete(remote.keys().next().value!);
        }
    }
    function ready(peer: string) {
        const ids = [...local].filter(([, key]) => cache.peek(key)).map(([id]) => id);
        for (let i = 0; i < ids.length; i += 128) options.announce(ids.slice(i, i + 128), peer);
    }
    function serve(request: Request) {
        const miss = () => new Response(null, { status: 404 });
        if (request.method !== 'GET' || new URL(request.url).pathname !== '/tile') return miss();
        const h = request.headers;
        const peer = h.get('x-peer'),
            id = h.get('x-tile'),
            stamp = h.get('x-time'),
            nonce = h.get('x-request');
        if (
            !peer ||
            !options.endpoint(peer) ||
            !id ||
            !stamp ||
            !nonce ||
            !/^\d{13}$/.test(stamp) ||
            Math.abs(Date.now() - Number(stamp)) > 10000 ||
            !valid(h.get('x-proof'), sign(secret, peer, boot, id, stamp, nonce))
        )
            return miss();
        const key = local.get(id);
        const bytes = key && cache.peek(key);
        if (!bytes) return miss();
        const digest = createHash('sha256').update(bytes).digest('hex');
        traffic.servedBytes += bytes.length;
        return new Response(bytes, {
            headers: {
                'cache-control': 'no-store',
                'content-length': String(bytes.length),
                'x-proof': sign(secret, boot, peer, id, nonce, digest).toString('hex')
            }
        });
    }
    async function pull(key: string) {
        if (pulling >= 8 || !remote.size) return;
        const id = idFor(key);
        const hint = remote.get(id);
        if (!hint) return;
        remote.delete(id);
        const { peer, at } = hint;
        const endpoint = options.endpoint(peer);
        if (!endpoint || performance.now() - at > 60000) return;
        pulling++;
        traffic.peerAttempts++;
        try {
            const stamp = String(Date.now()),
                nonce = randomUUID();
            const url = new URL('/tile', endpoint);
            url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
            const res = await fetch(url, {
                redirect: 'error',
                signal: AbortSignal.timeout(100),
                headers: {
                    'x-peer': boot,
                    'x-tile': id,
                    'x-time': stamp,
                    'x-request': nonce,
                    'x-proof': sign(secret, boot, peer, id, stamp, nonce).toString('hex')
                }
            });
            const length = Number(res.headers.get('content-length'));
            if (res.status !== 200 || !length || length > maxBytes) {
                await res.body?.cancel();
                return;
            }
            const bytes = new Uint8Array(await res.arrayBuffer());
            const digest = createHash('sha256').update(bytes).digest('hex');
            if (
                bytes.length === length &&
                valid(res.headers.get('x-proof'), sign(secret, peer, boot, id, nonce, digest))
            ) {
                traffic.peerHits++;
                traffic.peerBytes += bytes.length;
                return bytes;
            }
        } catch {
            // A peer is an optional fast path. Fall through to the shared store.
        } finally {
            pulling--;
        }
    }
    return {
        stats: () => ({ ...cache.stats(), ...traffic }),
        serve,
        learn,
        ready,
        read(
            this: void,
            key: string,
            load: () => Promise<Uint8Array<ArrayBuffer>>,
            priority: TilePriority
        ) {
            return cache(key, async () => (await pull(key)) ?? cache.origin(load), priority);
        },
        close() {
            clearTimeout(timer);
            remote.clear();
            local.clear();
            batch.clear();
        }
    };
}
