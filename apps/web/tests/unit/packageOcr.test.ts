import { expect, test } from 'bun:test';
import { mkdtemp, rm, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { checkOcrPackage, ocrRuntimeFiles, packageOcr } from '../../tools/packageOcr';

const root = resolve(import.meta.dir, '../..');

async function withPackage(use: (dir: string) => Promise<void>) {
    const serverDir = await mkdtemp(join(tmpdir(), 'ocr-package-'));
    try {
        await packageOcr(serverDir, root);
        await use(join(serverDir, 'library-ocr'));
    } finally {
        await rm(serverDir, { recursive: true, force: true });
    }
}

test('the OCR package check accepts the packaged runtime', () =>
    withPackage((dir) => checkOcrPackage(dir)));

test.each([...ocrRuntimeFiles])('the OCR package check fails without %s', (name) =>
    withPackage(async (dir) => {
        await rm(join(dir, name));
        await expect(checkOcrPackage(dir)).rejects.toThrow(`missing ${name}`);
    })
);

test('the OCR package check fails on an empty file', () =>
    withPackage(async (dir) => {
        await truncate(join(dir, 'eng.traineddata.gz'));
        await expect(checkOcrPackage(dir)).rejects.toThrow('missing eng.traineddata.gz');
    }));
