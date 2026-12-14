import { link, readdir, stat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import type { Db } from 'mongodb';

import { objectStore, assetKey, videoKey, assetReader } from '../assetStorage';
import { ASSET_DIR } from '../serverVariables';
import { heartbeatJob } from './repo';
import type { JobDocument } from './types';

export async function stageSource(name: string, local: string, dir: string, video = false) {
    const key = video ? videoKey(name) : assetKey(name);
    const store = objectStore();
    if (!store) return join(local, name);
    const input = join(dir, 'input');
    await mkdir(input);
    const path = join(input, name);
    const response = await store.read(key);
    const written = await Bun.write(path, response);
    if (written !== Number(response.headers.get('content-length')))
        throw Error('Incomplete media input');
    return path;
}

// A worker writes into its own scratch directory. Publishing an immutable
// completed file is atomic and safe to repeat after losing a lease.
export async function publishMedia(job: JobDocument, dir: string) {
    if (!(await heartbeatJob(job._id, job.leaseOwner!))) throw Error('Media job lease lost');
    for (const name of await readdir(dir)) {
        if (name === 'input') continue;
        const store = objectStore();
        if (store) {
            const key = assetKey(name);
            const path = join(dir, name);
            if (!(await heartbeatJob(job._id, job.leaseOwner!)))
                throw Error('Media job lease lost');
            try {
                await store.file(key, path, undefined, true);
            } catch (error) {
                if (
                    !String(error).includes('(412)') ||
                    (await store.size(key)) !== (await stat(path)).size
                )
                    throw error;
            }
            continue;
        }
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
        const size = video ? await assetReader(directory).size(url) : undefined;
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
        // A late result may also complete an upload from before the indexer existed.
        const assets = projectLibraryCollections(db).assets;
        const filter = { url, deletedAt: null };
        const updated = await assets.updateOne(
            {
                ...filter,
                $or: [
                    { mediaProcessing: true },
                    ...Object.entries(fields).map(([key, value]) => ({ [key]: { $ne: value } }))
                ]
            },
            {
                ...(Object.keys(fields).length ? { $set: fields } : {}),
                $unset: {
                    mediaProcessing: '',
                    mediaIndex: '',
                    mediaIndexOwner: '',
                    mediaRetryAt: ''
                }
            }
        );
        const matched =
            updated.matchedCount || (await assets.findOne(filter, { projection: { _id: 1 } }));
        if (matched || Number(job.completedAt) < Date.now() - 86400000)
            await jobs.updateOne(
                { _id: job._id, status: 'completed' },
                { $set: { assetStateReconciled: true } }
            );
    }
}
