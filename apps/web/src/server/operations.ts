import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId, type Db } from 'mongodb';

import { imageTextDetail } from '../lib/jobs/imageTextFailure';
import type { JobDocument } from '../lib/jobs/types';
import { tooLargeReason } from './imageTextPolicy';
import { jobCounts } from './jobCounts';
import { maintenance } from './libraryMaintenance';

export const processingStates = ['queued', 'running', 'completed', 'failed', 'stalled'] as const;
export const jobTypes = [
    'process_image_asset',
    'process_video_asset',
    'process_image_tiles',
    'recognize_image_text'
] as const;
type Options = {
    state?: (typeof processingStates)[number];
    type?: (typeof jobTypes)[number];
    job?: string;
    page: number;
};
export function jobDetail(j: JobDocument) {
    if (j.status === 'stalled') return 'Worker lease expired';
    if (j.status === 'completed') {
        if (!j.result || !('ocr' in j.result)) return 'Processed';
        // Only the fixed reason is shown. Stored text is never echoed.
        return j.result.ocr === 'skipped' && j.result.reason === tooLargeReason
            ? 'Skipped: ' + tooLargeReason
            : j.result.ocr;
    }
    if (!j.error) return j.status === 'running' ? 'Processing' : 'Awaiting worker';
    // The image text worker stores one of a fixed set of short reasons.
    if (j.type === 'recognize_image_text') return imageTextDetail(j.error);
    // Child process stderr can contain local paths. Only expose a diagnosis.
    if (/ENOENT|not found|unavailable|missing/i.test(j.error))
        return 'Source or processor unavailable';
    if (/timeout|timed out/i.test(j.error)) return 'Processing timed out';
    if (/lease|heartbeat/i.test(j.error)) return 'Worker interrupted';
    if (/ffmpeg/i.test(j.error)) return 'Video conversion failed';
    if (/tile/i.test(j.error)) return 'Tile generation or publication failed';
    return 'Processing failed. Check server logs with the job ID.';
}
export async function processingPage(db: Db, pool: string, options: Options, admin: boolean) {
    const jobs = operationsCollections<JobDocument>(db).jobs;
    const query = {
        ...(options.job ? { _id: new ObjectId(options.job) } : {}),
        ...(options.type ? { type: options.type } : {})
    };
    const where = { ...query, ...(options.state ? { status: options.state } : {}) };
    const [groups, workers, index, list] = await Promise.all([
        jobCounts(db, query),
        operationsCollections(db)
            .workers.find(
                { seen: { $gt: new Date(Date.now() - 86400000) } },
                { sort: { seen: -1 } }
            )
            .toArray(),
        maintenance(db).findOne({ _id: pool }),
        jobs
            .find(where, { sort: { createdAt: -1, _id: -1 }, skip: options.page * 25, limit: 26 })
            .toArray()
    ]);
    const videoUrl = (job: JobDocument) =>
        job.type === 'process_video_asset' && 'uploadId' in job.payload
            ? job.payload.uploadId + '.mp4'
            : '';
    const urls = admin ? list.map(videoUrl).filter(Boolean) : [];
    const labels = new Map<string, string>();
    if (urls.length) {
        const videos = projectLibraryCollections(db).assets.find(
            { url: { $in: urls }, deletedAt: null, hidden: { $ne: true } },
            { projection: { url: 1, name: 1 } }
        );
        for await (const video of videos) labels.set(video.url, String(video.name));
    }
    // Name the image an image text job read or skipped, under the same rule as videos.
    const imageIds = admin
        ? list.flatMap((j) =>
              j.type === 'recognize_image_text' &&
              'assetId' in j.payload &&
              ObjectId.isValid(j.payload.assetId)
                  ? [new ObjectId(j.payload.assetId)]
                  : []
          )
        : [];
    const images = new Map<string, string>();
    if (imageIds.length) {
        const rows = projectLibraryCollections(db).assets.find(
            { _id: { $in: imageIds }, deletedAt: null, hidden: { $ne: true } },
            { projection: { name: 1 } }
        );
        for await (const image of rows) images.set(String(image._id), String(image.name));
    }
    return {
        counts: processingStates.map((status) => ({ status, count: groups.get(status) ?? 0 })),
        workers: workers.map((w) => ({
            id: String(w._id),
            name: admin ? String(w.host) : String(w._id).slice(0, 8),
            kind: String(w.kind),
            slots: Number(w.slots),
            seen: Number(w.seen),
            live: Number(w.seen) > Date.now() - 35000
        })),
        coverage: {
            done: index?.done ?? 0,
            total: index?.total ?? 0,
            assets: index?.assets ?? 0,
            eligible: index?.eligible ?? 0,
            read: index?.read ?? 0,
            empty: index?.empty ?? 0,
            skipped: index?.skipped ?? 0,
            checked: Number(index?.checked ?? 0),
            error: !!index?.lastError,
            requested: !!index?.requested
        },
        more: list.length > 25,
        jobs: list.slice(0, 25).map((j) => ({
            id: String(j._id),
            type: j.type,
            status: j.status,
            attempts: j.attempts,
            max: j.maxAttempts,
            created: Number(j.createdAt),
            duration: j.startedAt
                ? Math.max(0, Number(j.completedAt ?? Date.now()) - Number(j.startedAt))
                : null,
            videoName: labels.get(videoUrl(j)),
            imageName:
                j.type === 'recognize_image_text' && 'assetId' in j.payload
                    ? images.get(j.payload.assetId)
                    : undefined,
            reencode:
                admin &&
                j.nodeId === pool &&
                j.type === 'process_video_asset' &&
                j.status === 'completed' &&
                'pooled' in j.payload &&
                !!j.payload.pooled &&
                j.payload.keepOriginal !== false &&
                labels.has(videoUrl(j)) &&
                !j.payload.reencodeOf,
            detail: jobDetail(j),
            available: workers.some(
                (w) =>
                    w.pool === j.nodeId &&
                    Number(w.seen) > Date.now() - 35000 &&
                    w.kind === (j.type === 'process_image_tiles' ? 'tiles' : 'media')
            )
        }))
    };
}
export async function retryJob(db: Db, id: string) {
    const _id = new ObjectId(id);
    return db.client.withSession((session) =>
        session.withTransaction(async () => {
            const jobs = operationsCollections<JobDocument>(db).jobs;
            const job = await jobs.findOne(
                { _id, status: { $in: ['failed', 'stalled'] } },
                { session }
            );
            if (!job) throw Error('This job is no longer retryable.');
            if (job.type === 'process_image_tiles') {
                if (!('assetId' in job.payload)) throw Error('Missing tiled asset');
                const reset = await projectLibraryCollections(db).assets.updateOne(
                    {
                        _id: new ObjectId(job.payload.assetId),
                        deepZoomJobId: id,
                        deletedAt: null,
                        'deepZoom.status': { $in: ['processing', 'failed', 'queued'] }
                    },
                    {
                        $set: { 'deepZoom.status': 'queued', updatedAt: Date.now() },
                        $unset: { 'deepZoom.error': '' }
                    },
                    { session }
                );
                if (!reset.matchedCount) throw Error('The tile source is no longer available.');
            }
            if ('uploadId' in job.payload) {
                // The asset shows processing again; the result sweep settles it either way.
                const url =
                    job.type === 'process_video_asset'
                        ? job.payload.uploadId + '.mp4'
                        : job.payload.sourceFilename;
                await projectLibraryCollections(db).assets.updateMany(
                    { url, deletedAt: null, mediaFailed: true },
                    { $set: { mediaProcessing: true }, $unset: { mediaFailed: '' } },
                    { session }
                );
            }
            const now = new Date();
            const change = await jobs.updateOne(
                { _id, status: job.status },
                {
                    $set: { status: 'queued', attempts: 0, runAfter: now, updatedAt: now },
                    $unset: {
                        startedAt: '',
                        completedAt: '',
                        leaseOwner: '',
                        leaseUntil: '',
                        lastHeartbeatAt: '',
                        error: '',
                        result: '',
                        assetStateReconciled: ''
                    }
                },
                { session }
            );
            if (!change.matchedCount) throw Error('Job changed. Refresh and try again.');
            return true;
        })
    );
}
