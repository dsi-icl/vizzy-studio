import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

import sharp from 'sharp';

import {
    ocrLimits,
    ocrReadable,
    ocrSource,
    type OcrAsset,
    type OcrMeasure
} from './imageTextPolicy';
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

// Decode only a file that ocrSource accepted. The pixel limit guards the decoder again.
async function recognize(getWorker: () => Worker, bytes: Buffer) {
    const input = sharp(bytes, { limitInputPixels: ocrLimits.pixels });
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

export type ImageRead = { file: string; text: string } | { skip: string } | { pending: true };

// Header probe only. Reject over-limit or animated files before decoding pixels.
async function probe(bytes: Buffer): Promise<Omit<OcrMeasure, 'bytes'>> {
    const metadata = await sharp(bytes, { limitInputPixels: ocrLimits.pixels })
        .metadata()
        .catch((err: unknown) => {
            if (err instanceof Error && err.message.includes('exceeds pixel limit')) return null;
            throw err;
        });
    if (!metadata) return {};
    const turned = (metadata.orientation ?? 1) >= 5;
    return {
        width: turned ? metadata.height : metadata.width,
        height: turned ? metadata.width : metadata.height,
        pages: metadata.pages,
        format: metadata.format,
        compression: metadata.compression
    };
}

// Serialise manual batches and automatic reads without letting an upload wait on OCR.
let available = Promise.resolve();
export async function withImageReader<T>(
    reader: LibraryReader,
    task: (read: (asset: OcrAsset) => Promise<ImageRead>) => Promise<T>
) {
    const turn = available;
    let release!: () => void;
    available = new Promise<void>((resolveTurn) => {
        release = resolveTurn;
    });
    await turn;
    let worker: Worker | undefined;
    try {
        return await task(async (asset) => {
            // Keep only the last file read. ocrSource stops at the first file that fits.
            let last: { file: string; bytes: Buffer } | undefined;
            const choice = await ocrSource(asset, async (file) => {
                if (!ocrReadable(asset, file)) throw new Error('Unsupported image');
                const size = await reader.size(file);
                if (size === null) {
                    // A missing original is a failure. A missing variant is passed over.
                    if (file === asset.url) throw Error('Image unavailable');
                    return null;
                }
                if (!Number.isSafeInteger(size) || size < 1) throw Error('Invalid image size');
                if (size > ocrLimits.bytes) return { bytes: size };
                const bytes = Buffer.alloc(size);
                let offset = 0;
                await consumeOriginal(reader, file, size, (part) => {
                    bytes.set(part, offset);
                    offset += part.byteLength;
                });
                last = { file, bytes };
                return { bytes: size, ...(await probe(bytes)) };
            });
            if (!('file' in choice)) return choice;
            if (last?.file !== choice.file) throw Error('Image unavailable');
            try {
                const text = await recognize(() => (worker ??= ocrWorker()), last.bytes);
                return { file: choice.file, text };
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
