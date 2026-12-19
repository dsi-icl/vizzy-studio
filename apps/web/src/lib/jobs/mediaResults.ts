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
            status: { $in: ['completed', 'failed', 'stalled'] },
            assetStateReconciled: { $ne: true },
            $or: [
                { assetStateRetryAt: { $exists: false } },
                { assetStateRetryAt: { $lte: new Date() } }
            ]
        },
        { sort: { completedAt: 1 }, limit: 100 }
    );
    for await (const job of cursor) {
        const p = job.payload;
        if (!('uploadId' in p)) continue;
        const video = job.type === 'process_video_asset';
        const url = video ? p.uploadId + '.mp4' : p.sourceFilename;
        const assets = projectLibraryCollections(db).assets;
        const filter = { url, deletedAt: null };
        // Failed blocking uploads have no asset row. Back off so these cannot
        // occupy the entire sweep and starve later successful uploads.
        const expired = Number(job.completedAt) < Date.now() - 86400000;
        const acknowledge = (matched: boolean) =>
            jobs.updateOne(
                { _id: job._id, status: job.status },
                matched || expired
                    ? { $set: { assetStateReconciled: true }, $unset: { assetStateRetryAt: '' } }
                    : { $set: { assetStateRetryAt: new Date(Date.now() + 30000) } }
            );
        const size =
            video && job.status === 'completed'
                ? await assetReader(directory).size(url)
                : undefined;
        // Treat a missing output as transient until the reconciliation window
        // ends. Never acknowledge an expired missing output as playable.
        if (job.status !== 'completed' || (video && !size && expired)) {
            // Only a terminal attempt can fail an asynchronous upload. The job can
            // finish before the upload handler inserts the corresponding row.
            const result = await assets.updateOne(
                { ...filter, mediaProcessing: true },
                { $set: { mediaFailed: true }, $unset: { mediaProgress: '', mediaProcessing: '' } }
            );
            await acknowledge(result.matchedCount > 0);
            continue;
        }
        const result = job.result;
        if (video && !size) {
            // Completion alone cannot expose a missing or empty output.
            await acknowledge(false);
            continue;
        }
        const fields = {
            ...(result && 'blurhash' in result && result.blurhash
                ? { blurhash: result.blurhash }
                : {}),
            ...(result && 'sizes' in result && result.sizes?.length ? { sizes: result.sizes } : {}),
            ...(video && result && 'duration' in result && result.duration
                ? { duration: result.duration }
                : {}),
            ...(result && 'previewFilename' in result && result.previewFilename
                ? { previewUrl: result.previewFilename }
                : {}),
            ...(size != null ? { size } : {})
        };
        // A late result may also complete an upload from before the indexer existed.
        const updated = await assets.updateOne(
            {
                ...filter,
                $or: [
                    { mediaProcessing: true },
                    { mediaFailed: true },
                    ...Object.entries(fields).map(([key, value]) => ({ [key]: { $ne: value } }))
                ]
            },
            {
                ...(Object.keys(fields).length ? { $set: fields } : {}),
                $unset: {
                    mediaProgress: '',
                    mediaProcessing: '',
                    mediaFailed: '',
                    mediaIndex: '',
                    mediaIndexOwner: '',
                    mediaRetryAt: ''
                }
            }
        );
        const matched =
            updated.matchedCount || (await assets.findOne(filter, { projection: { _id: 1 } }));
        await acknowledge(Boolean(matched));
    }
}
