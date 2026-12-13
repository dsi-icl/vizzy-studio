import { link, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import type { Db } from 'mongodb';

import { ASSET_DIR } from '../serverVariables';
import { heartbeatJob } from './repo';
import type { JobDocument } from './types';

// A worker writes into its own scratch directory. Publishing an immutable
// completed file is atomic and safe to repeat after losing a lease.
export async function publishMedia(job: JobDocument, dir: string) {
    if (!(await heartbeatJob(job._id, job.leaseOwner!))) throw Error('Media job lease lost');
    for (const name of await readdir(dir)) {
        await link(join(dir, name), join(ASSET_DIR, name)).catch((e) => {
            if (e.code !== 'EEXIST') throw e;
        });
    }
}

// The job and the upload can finish in either order. Persist the result on
// the asset even if the process disappears between those two writes.
export async function reconcileMedia(db: Db, pools: string[], directory: string) {
    const jobs = operationsCollections<JobDocument>(db).jobs;
    const cursor = jobs.find(
        {
            nodeId: { $in: pools },
            type: { $in: ['process_image_asset', 'process_video_asset'] },
            status: 'completed',
            assetStateReconciled: { $ne: true }
        },
        { sort: { completedAt: 1 }, limit: 100 }
    );
    for await (const job of cursor) {
        const p = job.payload;
        if (!('uploadId' in p)) continue;
        const video = job.type === 'process_video_asset';
        const url = video ? p.uploadId + '.mp4' : p.sourceFilename;
        const result = job.result;
        const size = video
            ? await stat(join(directory, url))
                  .then((s) => s.size)
                  .catch(() => undefined)
            : undefined;
        const fields = {
            ...(result && 'blurhash' in result && result.blurhash
                ? { blurhash: result.blurhash }
                : {}),
            ...(result && 'sizes' in result && result.sizes?.length ? { sizes: result.sizes } : {}),
            ...(result && 'previewFilename' in result && result.previewFilename
                ? { previewUrl: result.previewFilename }
                : {}),
            ...(size != null ? { size } : {})
        };
        const matched =
            !Object.keys(fields).length ||
            (
                await projectLibraryCollections(db).assets.updateOne(
                    { url, deletedAt: null },
                    { $set: fields }
                )
            ).matchedCount;
        if (matched || Number(job.completedAt) < Date.now() - 86400000)
            await jobs.updateOne(
                { _id: job._id, status: 'completed' },
                { $set: { assetStateReconciled: true } }
            );
    }
}
