import { afterAll, expect, mock, spyOn, test } from 'bun:test';

import { ObjectId } from 'mongodb';

import { imageTextFailure, imageTextUnknown } from '../../src/lib/jobs/imageTextFailure';
import type { JobDocument } from '../../src/lib/jobs/types';

const engineMissing = Object.assign(
    new Error(
        "Cannot find module '/app/.output/server/library-ocr/engine.mjs' imported from file:///app/.output/server/library-ocr/worker.mjs\n    at resolve (/app/node_modules/x.js:1:2)"
    ),
    { code: 'ERR_MODULE_NOT_FOUND' }
);

// The job repository reads its collections at import. The fakes below replace every call.
mock.module('../../src/server/collections', () => ({ dbCol: {}, collections: {} }));
async function fake(path: string, exports: Record<string, unknown>) {
    const real = { ...(await import(path)) };
    mock.module(path, () => ({ ...real, ...exports }));
    afterAll(() => {
        mock.module(path, () => real);
    });
}
const failures: string[] = [];
const job = {
    _id: new ObjectId(),
    type: 'recognize_image_text',
    payload: { assetId: '6b2678c4f9c75971d768f195' }
};
let claimed = false;
await fake('../../src/lib/jobs/repo', {
    claimNextJob: async () => (claimed ? null : ((claimed = true), job)),
    heartbeatJob: async () => {},
    completeJob: async () => {
        throw new Error('The failing job must not complete');
    },
    failJob: async (_id: ObjectId, _owner: string, reason: string) => void failures.push(reason)
});
await fake('../../src/server/libraryOcr', {
    indexUploadedImage: async () => {
        throw engineMissing;
    }
});

test('a failure becomes one short fixed reason without paths or stack frames', () => {
    expect(imageTextFailure(engineMissing)).toBe('OCR engine unavailable');
    expect(
        imageTextFailure(
            new Error(
                "ENOENT: no such file or directory, open '/app/.output/server/library-ocr/tesseract-core.wasm'"
            )
        )
    ).toBe('OCR engine unavailable');
    expect(imageTextFailure(new Error('Image unavailable'))).toBe('Original image unavailable');
    expect(imageTextFailure(new Error('Incomplete asset'))).toBe(
        'Original image incomplete or changed'
    );
    expect(imageTextFailure(new Error('Image recognition timed out'))).toBe(
        'Recognition timed out'
    );
    expect(imageTextFailure(new Error('Input buffer contains unsupported image format'))).toBe(
        'Image could not be decoded'
    );
    const database = Object.assign(new Error('connection refused'), { name: 'MongoNetworkError' });
    expect(imageTextFailure(database)).toBe('Database unavailable');
    for (const unknown of [
        new Error('/srv/private/x.png: denied\n    at a (/x.js:1:1)'),
        undefined
    ])
        expect(imageTextFailure(unknown)).toBe(imageTextUnknown);
});

test('the worker logs the cause with the asset and stores a short reason on the job', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
        const { drainImageTextQueue } = await import('../../src/lib/jobs/imageTextWorker');
        await drainImageTextQueue('pool');
        expect(failures).toEqual(['OCR engine unavailable']);
        const logged = warn.mock.calls.find((call) => String(call[0]).startsWith('[OCR]'));
        expect(logged).toContain(job.payload.assetId);
        expect(logged).toContain(engineMissing);
    } finally {
        warn.mockRestore();
    }
});

test('the Processing page shows a stored image text reason and nothing else', async () => {
    const { jobDetail } = await import('../../src/server/operations');
    const failed = { type: 'recognize_image_text', status: 'failed' } as JobDocument;
    expect(jobDetail({ ...failed, error: 'Recognition worker stopped' })).toBe(
        'Recognition worker stopped'
    );
    for (const error of [engineMissing.message, 'Optional image text processing failed'])
        expect(jobDetail({ ...failed, error })).toBe(imageTextUnknown);
});
