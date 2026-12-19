import '@tanstack/react-start/server-only';
import type { AssetDocument } from '@repo/db/documents';
import { operationsCollections } from '@repo/db/project-library';
import { ObjectId, type Db } from 'mongodb';

import type { JobDocument } from '~/lib/jobs/types';
import { mayRetryProcessing } from '~/lib/processingRetry';
import type { canEditProject } from '~/server/projectAuthz';

import { retryJob } from './operations';

type Actor = Parameters<typeof canEditProject>[0];
type Failed = Pick<AssetDocument, 'url' | 'createdBy' | 'projectId' | 'deepZoomJobId'> & {
    mediaFailed?: boolean;
    deepZoom?: { status?: string };
};

/** The failed job behind an asset's "Processing failed", or null when none is retryable. */
export async function failedJobOf(db: Db, asset: Failed): Promise<string | null> {
    const jobs = operationsCollections<JobDocument>(db).jobs;
    const failed = { status: { $in: ['failed', 'stalled'] as JobDocument['status'][] } };
    if (asset.deepZoom?.status === 'failed' && asset.deepZoomJobId) {
        const job = await jobs.findOne(
            { _id: new ObjectId(asset.deepZoomJobId), ...failed },
            { projection: { _id: 1 } }
        );
        return job ? String(job._id) : null;
    }
    if (!asset.mediaFailed) return null;
    const job = await jobs.findOne(
        {
            ...failed,
            $or: [
                { type: 'process_image_asset', 'payload.sourceFilename': asset.url },
                {
                    type: 'process_video_asset',
                    'payload.uploadId': asset.url.replace(/\.mp4$/, '')
                }
            ]
        },
        { sort: { createdAt: -1 }, projection: { _id: 1 } }
    );
    return job ? String(job._id) : null;
}

/**
 * Queues an asset's failed processing again, after `mayRetryProcessing`. `editsProject` is
 * `canEditProject`.
 */
export async function retryAssetProcessing(
    db: Db,
    actor: Actor,
    asset: Failed,
    editsProject: typeof canEditProject
) {
    const edits = await editsProject(actor, asset.projectId);
    if (!mayRetryProcessing(actor, asset.createdBy, edits)) return 'forbidden' as const;
    const job = await failedJobOf(db, asset);
    if (!job) return 'none' as const;
    await retryJob(db, job);
    return job;
}
