// Runs off the server event loop. Both the WASM and the language model are
// local files in development and in the Nitro output.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const dir = workerData.packaged;
const modulePath = dir ? join(dir, 'engine.mjs') : require.resolve('tesseract-wasm');
const model = dir
    ? join(dir, 'eng.traineddata.gz')
    : require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
const { createOCREngine } = await import(pathToFileURL(modulePath).href);
const wasmBinary = await readFile(join(dirname(modulePath), 'tesseract-core.wasm'));
const engine = await createOCREngine({ wasmBinary });
engine.loadModel(gunzipSync(await readFile(model)));
parentPort.on('message', ({ width, height, pixels }) => {
    engine.loadImage({ width, height, data: new Uint8ClampedArray(pixels) });
    // Keep useful words only. A blank result is a normal outcome for a photograph.
    const text = engine
        .getTextBoxes('word')
        .filter((word) => word.confidence >= 0.6)
        .map((word) => word.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 16000);
    engine.clearImage();
    parentPort.postMessage(/[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(text) ? text : '');
});
