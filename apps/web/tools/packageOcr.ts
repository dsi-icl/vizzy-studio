import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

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
}
