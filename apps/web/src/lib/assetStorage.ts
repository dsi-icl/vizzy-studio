import { createReadStream, openAsBlob } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { AwsClient } from 'aws4fetch';

export interface ByteRange {
    start: number;
    end: number;
}

export function parseByteRange(value: string, size: number): ByteRange | null {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
    if (!match || size <= 0 || (!match[1] && !match[2])) return null;
    const a = Number(match[1]),
        b = Number(match[2]);
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
    const start = match[1] ? a : Math.max(0, size - b);
    const end = match[1] && match[2] ? Math.min(b, size - 1) : size - 1;
    return start <= end ? { start, end } : null;
}

function filename(name: string) {
    if (
        !name ||
        name === '.' ||
        name === '..' ||
        /[\\/:]/.test(name) ||
        Array.from(name).some((c) => c.charCodeAt(0) < 32)
    )
        throw Error('Invalid asset name');
    return name;
}
export function assetKey(name: string) {
    return 'assets/' + filename(name);
}
export function videoKey(name: string) {
    return 'video-inputs/' + filename(name);
}
export function tileKey(tile: { sourceId: string; z: number; x: number; y: number }) {
    return ['tiles', filename(tile.sourceId), tile.z, tile.x, tile.y].join('/') + '.webp';
}

// Both Node (the tile worker) and Bun (the gateways) use path-style S3.
// Keep signed requests on the private endpoint and never redirect the browser.
export function createObjectStore(env: Record<string, string | undefined>) {
    const {
        VIZZY_S3_ENDPOINT: endpoint,
        VIZZY_S3_BUCKET: bucket,
        VIZZY_S3_ACCESS_KEY: accessKeyId,
        VIZZY_S3_SECRET_KEY: secretAccessKey,
        VIZZY_S3_REGION: region
    } = env;
    if (!endpoint && !bucket && !accessKeyId && !secretAccessKey && !region) return null;
    if (
        !endpoint ||
        !bucket ||
        !accessKeyId ||
        !secretAccessKey ||
        !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
    )
        throw Error('Incomplete Vizzy S3 settings or invalid bucket');
    const base = new URL(endpoint);
    if (
        !['http:', 'https:'].includes(base.protocol) ||
        base.pathname !== '/' ||
        base.username ||
        base.password ||
        base.search ||
        base.hash
    )
        throw Error('Expected a bare S3 endpoint origin');
    const signer = new AwsClient({
        service: 's3',
        accessKeyId,
        secretAccessKey,
        region: region || 'us-east-1',
        retries: 0
    });
    async function request(
        method: string,
        key: string,
        options: { body?: Blob; headers?: Record<string, string>; signal?: AbortSignal } = {}
    ) {
        const path = key
            .split('/')
            .map((part) => encodeURIComponent(filename(part)))
            .join('/');
        const url = base.origin + '/' + bucket + '/' + path;
        const { headers } = await signer.sign(url, { method, headers: options.headers });
        const timeout = AbortSignal.timeout(
            method === 'PUT' ? 30 * 60_000 : method === 'HEAD' ? 10000 : 10 * 60_000
        );
        const response = await fetch(url, {
            method,
            headers,
            body: options.body,
            redirect: 'error',
            signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
        });
        if (!response.ok) {
            await response.body?.cancel();
            if (response.status === 404 && (method === 'HEAD' || method === 'DELETE')) return null;
            throw Error('Object storage ' + method + ' failed (' + response.status + ')');
        }
        return response;
    }
    return {
        namespace: base.origin + '/' + bucket,
        async remove(key: string) {
            const response = await request('DELETE', key);
            await response?.body?.cancel();
        },
        async size(key: string) {
            const response = await request('HEAD', key);
            if (!response) return null;
            const length = response.headers.get('content-length');
            if (!length || !/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)))
                throw Error('Missing object length');
            return Number(length);
        },
        async put(key: string, body: Blob, signal?: AbortSignal, createOnly = false) {
            const response = await request('PUT', key, {
                body,
                signal,
                headers: {
                    'Content-Type': body.type || 'application/octet-stream',
                    ...(createOnly ? { 'If-None-Match': '*' } : {})
                }
            });
            await response?.body?.cancel();
        },
        async file(key: string, path: string, signal?: AbortSignal, createOnly = false) {
            const source = typeof Bun === 'undefined' ? await openAsBlob(path) : Bun.file(path);
            await this.put(key, source, signal, createOnly);
        },
        async read(key: string, range?: ByteRange, signal?: AbortSignal) {
            const response = await request('GET', key, {
                signal,
                headers: range ? { Range: 'bytes=' + range.start + '-' + range.end } : {}
            });
            if (!response?.body) throw Error('Object storage returned an empty response');
            if (
                range &&
                (response.status !== 206 ||
                    !response.headers
                        .get('content-range')
                        ?.startsWith('bytes ' + range.start + '-' + range.end + '/'))
            ) {
                await response.body.cancel();
                throw Error('Object storage ignored byte range');
            }
            return response;
        }
    };
}
export type ObjectStore = NonNullable<ReturnType<typeof createObjectStore>>;
let configured: ReturnType<typeof createObjectStore> | undefined;
export function objectStore() {
    if (configured === undefined) configured = createObjectStore(process.env);
    return configured;
}

// Existing renderers write to local scratch. Publish before reporting success.
export async function publishAsset(name: string, path: string, signal?: AbortSignal) {
    await objectStore()?.file(assetKey(name), path, signal);
}

export function assetReader(directory: string, store = objectStore()) {
    return {
        async size(name: string) {
            if (store) return store.size(assetKey(name));
            try {
                const info = await stat(join(directory, filename(name)));
                return info.isFile() ? info.size : null;
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
                throw error;
            }
        },
        async stream(name: string, range?: ByteRange, signal?: AbortSignal) {
            if (store) return (await store.read(assetKey(name), range, signal)).body!;
            return Readable.toWeb(
                createReadStream(join(directory, filename(name)), { ...range, signal })
            ) as unknown as ReadableStream<Uint8Array>;
        }
    };
}

export async function publishVariants(id: string, sizes: number[], originalWebp = false) {
    if (!objectStore()) return;
    const { ASSET_DIR } = await import('./serverVariables');
    for (const width of sizes) {
        const name = id + '_' + width + '.webp';
        const path = join(ASSET_DIR, name);
        // The full width of a WebP upload refers to the original file.
        if (
            originalWebp &&
            !(await stat(path).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'ENOENT') throw error;
                return null;
            }))
        )
            continue;
        await publishAsset(name, path);
    }
}
