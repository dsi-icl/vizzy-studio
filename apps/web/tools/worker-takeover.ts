/// <reference types="bun" />
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ObjectId } from 'mongodb';
import sharp from 'sharp';

const uri = new URL(process.env.VIZZY_TEST_MONGO!);
assert(['127.0.0.1', 'localhost'].includes(uri.hostname));
assert(!process.env.VIZZY_S3_ENDPOINT);
uri.pathname = '/worker_test_' + new ObjectId().toHexString();
const folder = await mkdtemp(join(tmpdir(), 'vizzy-worker-'));
Object.assign(process.env, {
    SERVER_DATABASE_URL: uri.href,
    APP_DATA_DIR: folder,
    ASSET_DIR: join(folder, 'assets'),
    NODE_ENV: 'test'
});
const { db } = await import('@repo/db');
assert.equal('/' + db.databaseName, uri.pathname);
const { collections } = await import('../src/server/collections');
const { mediaPool, videoInput } = await import('../src/lib/jobs/mediaPool');
const {
    enqueueJob,
    claimNextJob,
    markStalledRunningJobs,
    completeImageTileJob,
    completeJob,
    failJob,
    heartbeatJob
} = await import('../src/lib/jobs/repo');
const { projectLibraryCollections } = await import('@repo/db/project-library');
const { assets, imageText } = projectLibraryCollections(db);
const { ASSET_DIR } = await import('../src/lib/serverVariables');
const { startMediaWorker } = await import('../src/lib/jobs/mediaWorker');
const pool = await mediaPool();
const tile = new ObjectId(),
    image = new ObjectId(),
    projectId = new ObjectId();
try {
    const path = await videoInput('fixture.webm');
    await Bun.write(path, Bun.file('tooling/development/media/wave.webm'));
    await sharp({ create: { width: 300, height: 180, channels: 3, background: 'white' } })
        .png()
        .toFile(join(ASSET_DIR, 'image.png'));
    await Bun.write(join(ASSET_DIR, 'tile.png'), Bun.file(join(ASSET_DIR, 'image.png')));
    await sharp(join(ASSET_DIR, 'image.png')).webp().toFile(join(ASSET_DIR, 'tile.webp'));
    await assets.insertMany([
        { _id: image, _version: 1, createdAt: Date.now(), projectId, url: 'image.png', size: 1200 },
        {
            _id: tile,
            _version: 1,
            createdAt: Date.now(),
            projectId,
            url: 'tile.png',
            deepZoomJobId: String(tile),
            deepZoom: { status: 'processing' }
        }
    ]);
    const video = await enqueueJob({
        type: 'process_video_asset',
        nodeId: pool,
        payload: {
            uploadId: 'fixture',
            sourceFilename: 'fixture.webm',
            sourceExt: 'webm',
            pooled: true,
            duration: 2.6,
            numericId: 1
        }
    });
    const ocr = await enqueueJob({
        type: 'recognize_image_text',
        nodeId: pool,
        payload: { assetId: String(image) }
    });
    const sourceId = 'a'.repeat(64);
    await enqueueJob({
        id: tile,
        type: 'process_image_tiles',
        nodeId: pool,
        payload: {
            assetId: String(tile),
            sourceFilename: 'tile.png',
            sourceId,
            width: 2048,
            height: 2048,
            maxPixels: 5000000
        }
    });
    const types = ['process_image_tiles', 'process_video_asset', 'recognize_image_text'] as const;
    const lost = await Promise.all(types.map((type) => claimNextJob('lost-' + type, pool, [type])));
    for (const job of lost) assert.equal(job?.status, 'running');
    const ids = [tile, video, ocr];
    await collections.jobs.updateMany({ _id: { $in: ids } }, { $set: { leaseUntil: new Date(0) } });
    await Promise.all([markStalledRunningJobs(120000), markStalledRunningJobs(120000)]);
    assert.equal(await collections.jobs.countDocuments({ status: 'queued' }), 3);
    await collections.jobs.updateMany({ _id: { $in: ids } }, { $set: { runAfter: new Date(0) } });
    const replacement = await claimNextJob('replacement', pool, ['process_image_tiles']);
    assert(replacement);
    const ready = {
        schemaVersion: 1,
        width: 2048,
        height: 2048,
        status: 'ready',
        tiles: { sourceId, tileSize: 512, maxZoom: 2, format: 'webp' }
    } as const;
    const result = { sourceId, previewFilename: 'tile.webp', reused: true };
    await assert.rejects(completeImageTileJob(lost[0]!, lost[0]!.leaseOwner!, ready, result));
    await completeImageTileJob(replacement, 'replacement', ready, result);
    await assert.rejects(completeImageTileJob(replacement, 'replacement', ready, result));
    assert.equal(await assets.countDocuments({ 'deepZoom.status': 'ready' }), 1);
    const stop = await startMediaWorker();
    assert(stop);
    try {
        const until = Date.now() + 60000;
        while (
            (await collections.jobs.countDocuments({ _id: { $in: ids }, status: 'completed' })) !==
            3
        ) {
            if (Date.now() > until)
                throw Error(
                    'Replacement did not finish ' +
                        JSON.stringify(
                            await collections.jobs
                                .find({}, { projection: { type: 1, status: 1, error: 1 } })
                                .toArray()
                        )
                );
            await Bun.sleep(100);
        }
        for (const job of lost) {
            assert(job?.leaseOwner);
            assert.equal(await heartbeatJob(job._id, job.leaseOwner), false);
            assert.equal(await completeJob(job._id, job.leaseOwner, {}), false);
            await failJob(job._id, job.leaseOwner, 'late failure');
        }
        assert.equal(
            await collections.jobs.countDocuments({
                _id: { $in: ids },
                status: 'completed',
                attempts: 2
            }),
            3
        );
        assert.equal(await imageText.countDocuments({ _id: image }), 1);
        assert(Bun.file(join(ASSET_DIR, 'fixture.mp4')).size > 0);
        assert(!(await Bun.file(path).exists()));
        console.log(
            'PASS second-attempt video, OCR and tile publication with stale callbacks rejected'
        );
    } finally {
        await stop();
    }
} finally {
    await db.dropDatabase();
    await db.client.close();
    await rm(folder, { recursive: true, force: true });
}
