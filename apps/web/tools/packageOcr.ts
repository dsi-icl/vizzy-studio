import { copyFile, mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// The OCR worker loads these from the server output at runtime. A server without them
// only fails later, per image, inside the media worker.
export const ocrRuntimeFiles = [
    'worker.mjs',
    'engine.mjs',
    'tesseract-core.wasm',
    'eng.traineddata.gz'
] as const;

export async function packageOcr(serverDir: string, root: string) {
    const require = createRequire(join(root, 'package.json'));
    const dist = dirname(require.resolve('tesseract-wasm'));
    const dir = join(serverDir, 'library-ocr');
    await mkdir(dir, { recursive: true });
    await Promise.all([
        copyFile(join(root, 'tools', 'library-ocr.mjs'), join(dir, 'worker.mjs')),
        copyFile(join(dist, '..', 'LICENSE.md'), join(dir, 'tesseract-wasm-LICENSE.md')),
        copyFile(join(dist, 'lib.js'), join(dir, 'engine.mjs')),
        copyFile(join(dist, 'tesseract-core.wasm'), join(dir, 'tesseract-core.wasm')),
        copyFile(
            require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
            join(dir, 'eng.traineddata.gz')
        )
    ]);
    await checkOcrPackage(dir);
}

// Fail the build rather than ship a server that cannot read image text.
export async function checkOcrPackage(dir: string) {
    const missing: string[] = [];
    for (const name of ocrRuntimeFiles) {
        const file = await stat(join(dir, name)).catch(() => null);
        if (!file?.isFile() || file.size === 0) missing.push(name);
    }
    if (missing.length)
        throw new Error(`The OCR package in ${dir} is missing ${missing.join(', ')}`);
}
