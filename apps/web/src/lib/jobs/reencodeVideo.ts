import { createHash, randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

import { db } from '@repo/db';
import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId, type ClientSession } from 'mongodb';

import { objectStore, videoKey } from '../assetStorage';
import { mediaPool, videoInputs } from './mediaPool';
import { enqueueJob } from './repo';
import type { JobDocument } from './types';
import { videoEncoding } from './videoEncoding';

// The original job is the authority for the input path. Each profile gets a new
// immutable library asset so existing slides and release pins stay on the old MP4.
export async function reencodeVideo(
    id: string,
    actor: string,
    record: (asset: string, session: ClientSession) => Promise<void>
) {
    const jobs = operationsCollections<JobDocument>(db).jobs;
    const assets = projectLibraryCollections(db).assets;
    const pool = await mediaPool();
    const original = await jobs.findOne({
        _id: new ObjectId(id),
        type: 'process_video_asset',
        status: 'completed',
        nodeId: pool
    });
    const input = original?.payload;
    if (
        !input ||
        !('pooled' in input) ||
        !input.pooled ||
        input.reencodeOf ||
        !/^[a-f0-9]{32}$/.test(input.uploadId) ||
        !/^\.[a-z0-9]+$/.test(input.sourceExt) ||
        input.sourceFilename !== input.uploadId + '_raw' + input.sourceExt
    )
        return false;
    const store = objectStore();
    const bytes = store
        ? await store.size(videoKey(input.sourceFilename))
        : await stat(join(videoInputs, input.sourceFilename))
              .then((f) => (f.isFile() ? f.size : null))
              .catch(() => null);
    if (!bytes) return false;
    const jobId = new ObjectId(
        createHash('sha256')
            .update(JSON.stringify([id, videoEncoding]))
            .digest('hex')
            .slice(0, 24)
    );
    const uploadId = randomUUID().replaceAll('-', '');
    const assetId = new ObjectId();
    try {
        return await db.client.withSession((session) =>
            session.withTransaction(
                async () => {
                    const asset = await assets.findOne(
                        {
                            url: input.uploadId + '.mp4',
                            deletedAt: null,
                            hidden: { $ne: true },
                            mediaFailed: { $ne: true },
                            mediaProcessing: { $ne: true }
                        },
                        { session }
                    );
                    if (
                        !asset ||
                        (asset.videoOriginal &&
                            (asset.videoOriginal.bytes !== bytes ||
                                asset.videoOriginal.file !== input.sourceFilename))
                    )
                        return false;
                    const now = Date.now();
                    await assets.insertOne(
                        {
                            _id: assetId,
                            _version: 1,
                            projectId: asset.projectId,
                            name: asset.name + ' (re-encoded)',
                            url: uploadId + '.mp4',
                            mimeType: 'video/mp4',
                            size: 0,
                            mediaProcessing: true,
                            public: !!asset.public,
                            createdAt: now,
                            createdBy: actor,
                            ...(asset.duration ? { duration: asset.duration } : {}),
                            ...(asset.folder ? { folder: asset.folder } : {})
                        },
                        { session }
                    );
                    await enqueueJob({
                        id: jobId,
                        type: 'process_video_asset',
                        nodeId: pool,
                        session,
                        payload: {
                            uploadId,
                            sourceFilename: input.sourceFilename,
                            sourceExt: input.sourceExt,
                            pooled: true,
                            keepOriginal: true,
                            reencodeOf: id,
                            duration: input.duration,
                            numericId: 0
                        }
                    });
                    await record(String(assetId), session);
                    return true;
                },
                { writeConcern: { w: 'majority' } }
            )
        );
    } catch (err) {
        if (
            (err as { code?: number }).code === 11000 &&
            (await jobs.findOne({ _id: jobId, 'payload.reencodeOf': id }))
        )
            return 'exists';
        throw err;
    }
}
