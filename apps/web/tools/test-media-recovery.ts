// bun apps/web/tools/test-media-recovery.ts with LIBRARY_TEST_MONGO set.
// Use a fresh database and media volume, including in child processes.
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ObjectId } from 'mongodb';
import sharp from 'sharp';
const uri = process.env.LIBRARY_TEST_MONGO;
if (!uri) throw Error('Set LIBRARY_TEST_MONGO to a disposable replica set');
const child = process.argv[2];
const folder = child ? process.argv[4]! : await mkdtemp(join(tmpdir(), 'vizzy-media-'));
const url = new URL(uri);
url.pathname = '/media_test_' + (child ? process.argv[3] : new ObjectId().toHexString());
process.env.SERVER_DATABASE_URL = url.href;
Object.assign(process.env, { APP_DATA_DIR: folder, ASSET_DIR: join(folder, 'assets') });
process.env.NODE_ENV = 'test';
const { db } = await import('@repo/db');
assert.equal(db.databaseName, url.pathname.slice(1));
const { collections } = await import('../src/server/collections');
const { mediaPool, storageIdentity } = await import('../src/lib/jobs/mediaPool');
const { enqueueJob, claimNextJob, markStalledRunningJobs, heartbeatJob, completeJob } =
    await import('../src/lib/jobs/repo');
const pool = await mediaPool();
if (child) {
    if (child === 'run') {
        const { startMediaWorker } = await import('../src/lib/jobs/mediaWorker');
        await startMediaWorker();
        for (let i = 0; i < 200; i++) {
            if (await collections.jobs.findOne({ assetStateReconciled: true, status: 'completed' }))
                process.exit(0);
            await Bun.sleep(100);
        }
        process.exit(2);
    }
    const claim = await claimNextJob(child, pool);
    process.exit(claim ? 0 : 3);
}
const worker = (id: string) =>
    Bun.spawn(
        [
            process.execPath,
            import.meta.path,
            id,
            db.databaseName.slice('media_test_'.length),
            folder
        ],
        { env: { ...process.env }, stderr: 'inherit', stdout: 'inherit' }
    ).exited;
try {
    assert.notEqual(await storageIdentity(join(folder, 'other')), pool);
    const asset = join(folder, 'assets', 'source.png');
    await sharp({ create: { width: 300, height: 180, channels: 3, background: 'white' } })
        .png()
        .toFile(asset);
    const { projectLibraryCollections } = await import('@repo/db/project-library');
    const { assets, projects, commits, search, imageText } = projectLibraryCollections(db);
    const projectId = new ObjectId(),
        headCommitId = new ObjectId();
    await projects.insertOne({ _id: projectId, name: 'Index recovery', headCommitId });
    await commits.insertOne({
        _id: headCommitId,
        projectId,
        contentRevision: 1,
        content: { slides: [{ id: 'one', name: 'Original' }] }
    });
    await assets.insertOne({ url: 'source.png', projectId, size: 1200 });
    const _id = await enqueueJob({
        type: 'process_image_asset',
        nodeId: pool,
        payload: { sourceFilename: 'source.png', sourceExt: '.png', uploadId: 'source' }
    });
    assert.deepEqual((await Promise.all([worker('A'), worker('B')])).sort(), [0, 3]);
    const job = await collections.jobs.findOneAndUpdate(
        { _id },
        { $set: { leaseUntil: new Date(0) } }
    );
    assert.ok(job?.leaseOwner);
    assert.equal(await heartbeatJob(_id, job.leaseOwner), false);
    assert.equal(await completeJob(_id, job.leaseOwner, { sizes: [1] }), false);
    await markStalledRunningJobs(120000, { nodeId: pool });
    assert.equal((await collections.jobs.findOne({ _id }))?.status, 'queued');
    const replacement = worker('run');
    // Wait for the cold projection, then edit the head from another process.
    // No library search runs here, so only the change observer can refresh it.
    for (let i = 0; i < 80 && !(await search.findOne({ _id: headCommitId })); i++)
        await Bun.sleep(100);
    assert.ok(await search.findOne({ _id: headCommitId }));
    await commits.updateOne(
        { _id: headCommitId },
        { $set: { 'content.slides.0.name': 'Revised', contentRevision: 2 } }
    );
    assert.equal(await replacement, 0);
    assert.ok(await search.findOne({ _id: headCommitId, 'slides.title': 'Revised' }));
    assert.equal(await imageText.countDocuments({ empty: true }), 1);
    console.log('PASS background OCR and incremental search on a mutable head');
    assert.deepEqual((await assets.findOne({ url: 'source.png' }))?.sizes, [50, 200, 300]);
    assert.equal((await collections.jobs.findOne({ _id }))?.attempts, 2);
    assert.ok((await readFile(join(folder, 'assets', 'source_200.webp'))).length);
    console.log('PASS competing claims, lost lease, replacement worker and persisted variants');
} finally {
    await db.dropDatabase();
    await db.client.close();
    await rm(folder, { recursive: true, force: true });
}
