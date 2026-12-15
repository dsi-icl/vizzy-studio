/// <reference types="bun" />
import assert from 'node:assert/strict';
import { join } from 'node:path';

const url = new URL(process.env.SERVER_DATABASE_URL!);
assert(['localhost', '127.0.0.1'].includes(url.hostname));
assert.match(url.pathname, /^\/vizzy_ui_disposable_[a-f0-9]{32}$/);
assert(process.env.APP_DATA_DIR && !process.env.VIZZY_S3_ENDPOINT);
const { db } = await import('@repo/db');
const { ASSET_DIR } = await import('../src/lib/serverVariables');
const { mediaPool, videoInput } = await import('../src/lib/jobs/mediaPool');
const { enqueueJob, getJobById } = await import('../src/lib/jobs/repo');
const { startMediaWorker } = await import('../src/lib/jobs/mediaWorker');
const uploadId = crypto.randomUUID();
const sourceFilename = uploadId + '.webm';
const source = await videoInput(sourceFilename);
await Bun.write(source, Bun.file('tooling/development/media/wave.webm'));
const job = await enqueueJob({
    nodeId: await mediaPool(),
    type: 'process_video_asset',
    payload: {
        uploadId,
        sourceFilename,
        sourceExt: 'webm',
        duration: 2.6,
        numericId: 1,
        pooled: true
    }
});
const stop = await startMediaWorker();
assert(stop);
try {
    const until = Date.now() + 15000;
    for (;;) {
        const row = await getJobById(job);
        assert(
            row && ['queued', 'running'].includes(row.status),
            'Transcode left queue before drain'
        );
        if (row.status === 'running' && row.lastProgressAt) break;
        if (Date.now() > until) throw Error('No transcode progress');
        await Bun.sleep(25);
    }
} finally {
    await stop();
    await db.client.close();
}
assert(Bun.file(join(ASSET_DIR, uploadId + '.mp4')).size > 0);
assert(!(await Bun.file(source).exists()), 'Raw input must retire only after accepted completion');
console.log('PASS drained during live FFmpeg transcode and published output');
