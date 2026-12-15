/// <reference types="bun" />
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import { MongoClient } from 'mongodb';

if (!process.env.VIZZY_TEST_MONGO)
    throw Error('Provide VIZZY_TEST_MONGO pointing at a disposable MongoDB');
const uri = new URL(process.env.VIZZY_TEST_MONGO);
if (uri.protocol !== 'mongodb:' || !['localhost', '127.0.0.1'].includes(uri.hostname))
    throw Error('Use a local test database');
uri.pathname = '/vizzy_media_test_' + randomUUID().replaceAll('-', '');
const client = new MongoClient(uri.href);
const db = client.db();
const dir = await mkdtemp(join(tmpdir(), 'vizzy-readiness-'));
process.env.SERVER_DATABASE_URL = uri.href;
process.env.APP_DATA_DIR = dir;
process.env.SERVER_AUTH_SECRET = randomUUID();
process.env.SERVER_CONFIG_ENCRYPTION_KEY = randomUUID();
delete process.env.VIZZY_S3_ENDPOINT;
try {
    const { reconcileMedia } = await import('../src/lib/jobs/mediaResults');
    const jobs = operationsCollections(db).jobs;
    const assets = projectLibraryCollections(db).assets;
    const run = () => reconcileMedia(db, ['fixture'], dir);
    const insert = (id: string) =>
        assets.insertOne({ url: id + '.mp4', mediaProcessing: true, mediaProgress: 48 });
    const job = (id: string, status: string, completedAt = new Date()) =>
        jobs.insertOne({
            nodeId: 'fixture',
            type: 'process_video_asset',
            payload: { uploadId: id },
            status,
            completedAt
        });
    for (const status of ['failed', 'stalled', 'queued', 'completed']) {
        await insert(status);
        await job(status, status);
    }
    await job('early', 'failed');
    await insert('expired');
    await job('expired', 'completed', new Date(Date.now() - 86400001));
    await run();
    for (const status of ['failed', 'stalled', 'expired']) {
        const asset = await assets.findOne({ url: status + '.mp4' });
        assert.equal(asset?.mediaFailed, true);
        assert.equal(asset?.mediaProcessing, undefined);
        assert.equal(asset?.mediaProgress, undefined);
    }
    for (const status of ['queued', 'completed'])
        assert.equal((await assets.findOne({ url: status + '.mp4' }))?.mediaProcessing, true);
    await insert('early');
    await Bun.write(join(dir, 'completed.mp4'), new Uint8Array([42]));
    await jobs.updateMany(
        { assetStateRetryAt: { $exists: true } },
        { $unset: { assetStateRetryAt: '' } }
    );
    await run();
    assert.equal((await assets.findOne({ url: 'early.mp4' }))?.mediaFailed, true);
    const ready = await assets.findOne({ url: 'completed.mp4' });
    assert.equal(ready?.mediaProcessing, undefined);
    assert.equal(ready?.mediaProgress, undefined);
    assert.equal(ready?.size, 1);
    console.log(
        'PASS deferred media, failed/stalled jobs, upload race, missing output and recovery'
    );
} finally {
    await db.dropDatabase();
    await client.close();
    await rm(dir, { recursive: true, force: true });
}
