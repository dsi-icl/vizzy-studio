import { existsSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

import sharp from 'sharp';

export function imageFile(name: unknown): name is string {
    return (
        typeof name === 'string' && /^[a-z0-9_-][\w.-]*\.(?:png|jpe?g|webp|tiff?|avif)$/i.test(name)
    );
}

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

async function recognize(getWorker: () => Worker, filename: string) {
    const { data, info } = await sharp(filename, { limitInputPixels: 40000000 })
        .rotate()
        .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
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

let busy = false;
export async function withImageReader<T>(
    directory: string,
    task: (read: (file: string) => Promise<string>) => Promise<T>
) {
    if (busy) throw new Error('Another image scan is in progress. Try again shortly.');
    busy = true;
    let worker: Worker | undefined;
    try {
        return await task(async (file) => {
            if (!imageFile(file)) throw new Error('Unsupported image');
            const path = join(directory, file);
            const info = await lstat(path);
            if (!info.isFile() || info.size > 32 * 1024 * 1024)
                throw new Error('Image unavailable or oversized');
            try {
                return await recognize(() => (worker ??= ocrWorker()), path);
            } catch (error) {
                await worker?.terminate();
                worker = undefined;
                throw error;
            }
        });
    } finally {
        busy = false;
        await worker?.terminate();
    }
}
