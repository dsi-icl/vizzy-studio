import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

import sharp from 'sharp';

import { imageFile, ocrLimits, reasonableRaster } from './imageTextPolicy';
import { consumeOriginal, type LibraryReader } from './libraryStorage';

// Boot one local WASM worker per batch and release its model and heap afterwards.
// Nitro puts the standalone worker beside its server entry point.
function ocrWorker() {
    const packaged = join(dirname(resolve(process.argv[1] || '.')), 'library-ocr');
    const built = existsSync(join(packaged, 'worker.mjs'));
    const dev = existsSync('tools/library-ocr.mjs')
        ? 'tools/library-ocr.mjs'
        : 'apps/web/tools/library-ocr.mjs';
    return new Worker(built ? join(packaged, 'worker.mjs') : resolve(dev), {
        workerData: { packaged: built ? packaged : null }
    });
}

async function recognize(getWorker: () => Worker, bytes: Buffer) {
    // Header probe only. Reject over-limit or animated originals before decoding pixels.
    const input = sharp(bytes, { limitInputPixels: ocrLimits.pixels });
    const metadata = await input.metadata().catch((err: unknown) => {
        if (err instanceof Error && err.message.includes('exceeds pixel limit')) return null;
        throw err;
    });
    if (!metadata || !reasonableRaster(metadata)) return null;
    const { data, info } = await input
        .rotate()
        .resize({
            width: ocrLimits.outputEdge,
            height: ocrLimits.outputEdge,
            fit: 'inside',
            withoutEnlargement: true
        })
        .flatten({ background: 'white' })
        .toColourspace('srgb')
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    const worker = getWorker();
    return new Promise<string>((done, fail) => {
        const timer = setTimeout(() => finish(new Error('Image recognition timed out')), 20000);
        function finish(result: string | Error) {
            clearTimeout(timer);
            worker.off('message', finish);
            worker.off('error', finish);
            worker.off('exit', exited);
            if (typeof result === 'string') done(result);
            else fail(result);
        }
        function exited() {
            finish(new Error('Image recognition worker exited'));
        }
        worker.once('message', finish);
        worker.once('error', finish);
        worker.once('exit', exited);
        worker.postMessage({ width: info.width, height: info.height, pixels: data });
    });
}

// Serialise manual batches and automatic reads without letting an upload wait on OCR.
let available = Promise.resolve();
export async function withImageReader<T>(
    reader: LibraryReader,
    task: (read: (file: string) => Promise<string | null>) => Promise<T>
) {
    const turn = available;
    let release!: () => void;
    available = new Promise<void>((resolveTurn) => {
        release = resolveTurn;
    });
    await turn;
    let worker: Worker | undefined;
    try {
        return await task(async (file) => {
            if (!imageFile(file)) throw new Error('Unsupported image');
            const size = await reader.size(file);
            if (size === null) throw Error('Image unavailable');
            if (size > ocrLimits.bytes) return null;
            if (!Number.isSafeInteger(size) || size < 1) throw Error('Invalid image size');
            const bytes = Buffer.alloc(size);
            let offset = 0;
            await consumeOriginal(reader, file, size, (part) => {
                bytes.set(part, offset);
                offset += part.byteLength;
            });
            try {
                return await recognize(() => (worker ??= ocrWorker()), bytes);
            } catch (error) {
                await worker?.terminate();
                worker = undefined;
                throw error;
            }
        });
    } finally {
        try {
            await worker?.terminate();
        } finally {
            release();
        }
    }
}
