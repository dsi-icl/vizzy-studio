import { createReadStream } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { assetReader, objectStore } from '../lib/assetStorage';

// Structural subset of the cluster branch's assetReader. Only a definitive
// absence returns null. Transient errors must never be reported as deletions.
export interface LibraryReader {
    size(name: string): Promise<number | null>;
    stream(name: string): Promise<ReadableStream<Uint8Array>>;
    inspect?(name: string): Promise<{ size: number; version: string } | null>;
}
export const localName = (name: unknown): name is string =>
    typeof name === 'string' && /^[\w-][\w.-]*$/.test(name);
export function libraryReader(directory: string): LibraryReader {
    if (objectStore()) return assetReader(directory);
    function path(name: string) {
        if (!localName(name)) throw Error('Invalid asset name');
        return join(directory, name);
    }
    async function inspect(name: string) {
        try {
            const file = await lstat(path(name));
            return file.isFile()
                ? { size: file.size, version: file.mtimeMs + ':' + file.size }
                : null;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw error;
        }
    }
    return {
        inspect,
        async size(name) {
            return (await inspect(name))?.size ?? null;
        },
        async stream(name) {
            return Readable.toWeb(
                createReadStream(path(name))
            ) as unknown as ReadableStream<Uint8Array>;
        }
    };
}
export async function inspectOriginal(reader: LibraryReader, name: string) {
    if (!localName(name)) throw Error('Invalid asset name');
    if (reader.inspect) return reader.inspect(name);
    const size = await reader.size(name);
    return size === null ? null : { size, version: 'immutable:' + size };
}

// Verify the actual byte count even if a remote object changed after HEAD.
export async function consumeOriginal(
    reader: LibraryReader,
    name: string,
    size: number,
    consume: (part: Uint8Array) => void
) {
    if (!localName(name) || !Number.isSafeInteger(size) || size < 0)
        throw Error('Invalid asset metadata');
    const stream = (await reader.stream(name)).getReader();
    let received = 0;
    try {
        for (;;) {
            const { value, done } = await stream.read();
            if (done) break;
            received += value.byteLength;
            if (received > size) throw Error('Asset exceeded declared length');
            consume(value);
        }
        if (received !== size) throw Error('Incomplete asset');
    } finally {
        await stream.cancel().catch(() => {});
        stream.releaseLock();
    }
}
