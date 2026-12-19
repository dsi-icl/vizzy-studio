type TileBytes = Uint8Array<ArrayBuffer>;
export type TilePriority = 'visible' | 'prefetch';

// Cache immutable bytes only. Call after checking the current asset, coordinates
// and caller for every request. One cancelled browser must not abort other readers.
export function createTileCache({
    capacity = 128 * 1024 * 1024,
    concurrency = 32,
    queueLimit = 1536,
    stored = (_key: string) => {}
} = {}) {
    const entries = new Map<string, TileBytes>();
    const pending = new Map<string, Promise<TileBytes>>();
    const queue: Array<() => void> = [];
    let used = 0,
        active = 0,
        speculative = 0;
    const counts = {
        reads: 0,
        hits: 0,
        joined: 0,
        rejected: 0,
        prefetch: 0,
        evictions: 0,
        peakQueue: 0,
        originReads: 0,
        originErrors: 0,
        originBytes: 0,
        originMs: 0
    };
    async function load(key: string, loader: () => Promise<TileBytes>, priority: TilePriority) {
        // Never queue speculation ahead of demand. Leave at least one lane for
        // visible requests even when testing with a very small concurrency limit.
        if (priority === 'prefetch') {
            if (queue.length || active >= concurrency - 1 || speculative >= 2) {
                counts.rejected++;
                throw Error('Prefetch busy');
            }
            speculative++;
        }
        if (active >= concurrency) {
            if (queue.length >= queueLimit) {
                counts.rejected++;
                throw Error('Tile queue full');
            }
            await new Promise<void>((resolve) => {
                queue.push(resolve);
                counts.peakQueue = Math.max(counts.peakQueue, queue.length);
            });
        } else active++;
        try {
            const bytes = await loader();
            const cost = bytes.byteLength + 256;
            if (cost <= capacity) {
                while (used + cost > capacity) {
                    const oldest = entries.keys().next().value!;
                    used -= entries.get(oldest)!.byteLength + 256;
                    entries.delete(oldest);
                    counts.evictions++;
                }
                entries.set(key, bytes);
                used += cost;
                stored(key);
            }
            return bytes;
        } finally {
            if (priority === 'prefetch') speculative--;
            const next = queue.shift();
            if (next) next();
            else active--;
        }
    }
    function read(
        key: string,
        loader: () => Promise<TileBytes>,
        priority: TilePriority = 'visible'
    ) {
        counts.reads++;
        if (priority === 'prefetch') counts.prefetch++;
        const hit = entries.get(key);
        if (hit) {
            counts.hits++;
            entries.delete(key);
            entries.set(key, hit);
            return Promise.resolve(hit);
        }
        const existing = pending.get(key);
        if (existing) {
            counts.joined++;
            return existing;
        }
        const job = load(key, loader, priority).finally(() => pending.delete(key));
        pending.set(key, job);
        return job;
    }
    async function origin(loader: () => Promise<TileBytes>) {
        const start = performance.now();
        counts.originReads++;
        try {
            const bytes = await loader();
            counts.originBytes += bytes.length;
            return bytes;
        } catch (error) {
            counts.originErrors++;
            throw error;
        } finally {
            counts.originMs += performance.now() - start;
        }
    }
    function stats() {
        return {
            ...counts,
            originMs: Math.round(counts.originMs),
            active,
            queued: queue.length,
            used,
            entries: entries.size
        };
    }
    // Peer reads can only inspect completed entries. They cannot start a load,
    // recurse through the mesh, or displace local demand in the LRU.
    return Object.assign(read, { stats, origin, peek: (key: string) => entries.get(key) });
}
