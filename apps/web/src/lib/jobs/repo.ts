import { createHash } from 'node:crypto';
import { copyFile, link, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { db } from '@repo/db';
import type { AssetDocument } from '@repo/db/documents';
import type { ImageDeepZoomAsset } from '@repo/db/schema';
import { ObjectId, type ClientSession } from 'mongodb';

import { logAudit, type AuditLogInput } from '~/server/audit';
import { dbCol, collections } from '~/server/collections';

import { publishAsset } from '../assetStorage';
import { PUBLIC_ASSET_PROJECT_ID } from '../constants';
import { ASSET_DIR } from '../serverVariables';
import type { ImageTileUploadSettings } from './imageTileRuntime';
import type {
    JobDocument,
    JobPayload,
    JobResult,
    JobType,
    ProcessImageTilesPayload,
    ProcessImageTilesResult
} from './types';

const LEASE_MS = 30_000;
const RETRY_BACKOFF_MS = 5_000;

async function auditImageTileJob(
    job: JobDocument,
    event: 'STARTED' | 'COMPLETED' | 'FAILED' | 'RETRY_SCHEDULED',
    at: Date,
    details: {
        error?: string;
        reasonCode?: string;
        changes?: AuditLogInput['changes'];
    } = {}
) {
    try {
        const payload = job.payload as ProcessImageTilesPayload;
        const asset =
            payload.projectId && payload.createdBy
                ? null
                : await dbCol.assets.findDeepZoomUpload(payload.assetId);
        await logAudit({
            action: `IMAGE_TILE_PROCESSING_${event}`,
            actorId: 'system:image-worker',
            projectId: payload.projectId ?? asset?.projectId ?? null,
            resourceType: 'asset',
            resourceId: payload.assetId,
            outcome: event === 'FAILED' || event === 'RETRY_SCHEDULED' ? 'failure' : 'success',
            reasonCode: details.reasonCode,
            error: details.error,
            changes: {
                status: {
                    STARTED: 'running',
                    COMPLETED: 'completed',
                    FAILED: 'failed',
                    RETRY_SCHEDULED: 'queued'
                }[event],
                sourceId: payload.sourceId,
                width: payload.width,
                height: payload.height,
                startedAt: job.startedAt?.getTime() ?? null,
                // Recovery measures time until detection, including the missed heartbeat window.
                durationMs: job.startedAt
                    ? Math.max(0, at.getTime() - job.startedAt.getTime())
                    : null,
                ...details.changes
            },
            executionContext: {
                surface: 'job',
                operation: 'process_image_tiles',
                details: {
                    jobId: String(job._id),
                    nodeId: job.nodeId,
                    workerId: job.leaseOwner ?? null,
                    createdBy: payload.createdBy ?? asset?.createdBy ?? null,
                    attempt: job.attempts,
                    maxAttempts: job.maxAttempts
                }
            }
        });
    } catch (error) {
        // Context lookup failures, like audit writes, must not change job outcomes.
        console.error('[ImageTiles] Failed to write job audit:', error);
    }
}

let indexesReady = false;

export async function ensureJobIndexes() {
    if (indexesReady) return;
    await collections.jobs.createIndexes([
        {
            key: { nodeId: 1, status: 1, runAfter: 1, createdAt: 1 },
            name: 'nodeId_status_runAfter_createdAt'
        },
        { key: { status: 1, completedAt: 1, type: 1 } },
        { key: { leaseUntil: 1 }, name: 'leaseUntil' },
        { key: { updatedAt: 1 }, name: 'updatedAt' },
        { key: { status: 1, createdAt: -1, _id: -1 } },
        { key: { createdAt: -1, _id: -1 } },
        { key: { type: 1, createdAt: -1, _id: -1 } },
        { key: { type: 1, 'payload.assetId': 1 } },
        { key: { nodeId: 1, assetStateReconciled: 1, status: 1, completedAt: -1 } }
    ]);
    indexesReady = true;
}

export async function enqueueJob({
    nodeId,
    type,
    payload,
    maxAttempts = 3,
    sourceVersion,
    id = new ObjectId(),
    session
}: {
    nodeId: string;
    type: JobType;
    payload: JobPayload;
    maxAttempts?: number;
    sourceVersion?: string;
    id?: ObjectId;
    session?: ClientSession;
}) {
    const now = new Date();
    const doc: JobDocument = {
        _id: id,
        nodeId,
        type,
        status: 'queued' as const,
        payload,
        attempts: 0,
        maxAttempts,
        ...(sourceVersion ? { sourceVersion } : {}),
        runAfter: now,
        createdAt: now,
        updatedAt: now
    };
    const inserted = await collections.jobs.insertOne(doc, { session });
    return inserted.insertedId;
}

export async function getJobById(jobId: ObjectId) {
    return collections.jobs.findOne({ _id: jobId });
}

export async function claimNextJob(
    workerId: string,
    nodeId: string | string[],
    types: JobType[] = ['process_image_asset', 'process_video_asset']
) {
    return collections.jobs.findOneAndUpdate(
        {
            nodeId: Array.isArray(nodeId) ? { $in: nodeId } : nodeId,
            type: { $in: types },
            status: 'queued',
            $expr: { $lte: ['$runAfter', '$$NOW'] }
        },
        [
            {
                $set: {
                    status: 'running',
                    leaseOwner: { $literal: workerId },
                    leaseUntil: { $add: ['$$NOW', LEASE_MS] },
                    startedAt: '$$NOW',
                    lastHeartbeatAt: '$$NOW',
                    updatedAt: '$$NOW',
                    attempts: { $add: [{ $ifNull: ['$attempts', 0] }, 1] }
                }
            }
        ],
        { sort: { createdAt: 1 }, returnDocument: 'after', writeConcern: { w: 'majority' } }
    );
}

// Every claim uses a fresh owner ID. A delayed heartbeat cannot resurrect an
// expired attempt, even in the interval before a reaper observes it.
function running(jobId: ObjectId, owner: string) {
    return {
        _id: jobId,
        status: 'running' as const,
        leaseOwner: owner,
        $expr: { $gt: ['$leaseUntil', '$$NOW'] }
    };
}
export async function heartbeatJob(jobId: ObjectId, workerId: string, progress?: number) {
    const result = await collections.jobs.updateOne(running(jobId, workerId), [
        {
            $set: {
                leaseUntil: { $add: ['$$NOW', LEASE_MS] },
                lastHeartbeatAt: '$$NOW',
                updatedAt: '$$NOW',
                ...(typeof progress === 'number' ? { lastProgressAt: '$$NOW' } : {})
            }
        }
    ]);
    return result.matchedCount === 1;
}

export async function completeJob(jobId: ObjectId, workerId: string, result: JobResult) {
    const now = new Date();
    const write = await collections.jobs.updateOne(
        running(jobId, workerId),
        {
            $set: {
                status: 'completed',
                result,
                completedAt: now,
                updatedAt: now
            },
            $unset: { leaseOwner: '', leaseUntil: '', error: '' }
        },
        { writeConcern: { w: 'majority' } }
    );
    return write.matchedCount === 1;
}

// Return a claimed job to the queue without spending an attempt, for work that waits on
// another job rather than failing.
export async function deferJob(jobId: ObjectId, workerId: string, delayMs: number) {
    const write = await collections.jobs.updateOne(running(jobId, workerId), [
        {
            $set: {
                status: 'queued',
                runAfter: { $add: ['$$NOW', delayMs] },
                updatedAt: '$$NOW',
                attempts: { $max: [0, { $subtract: ['$attempts', 1] }] }
            }
        },
        { $unset: ['leaseOwner', 'leaseUntil', 'startedAt'] }
    ]);
    return write.matchedCount === 1;
}

export async function failJob(jobId: ObjectId, workerId: string, error: string) {
    const now = new Date();
    const current = await collections.jobs.findOne({ _id: jobId });
    if (!current) return;

    const shouldRetry = current.attempts < current.maxAttempts;
    await collections.jobs.updateOne(
        running(jobId, workerId),
        shouldRetry
            ? {
                  $set: {
                      status: 'queued',
                      error,
                      runAfter: new Date(now.getTime() + RETRY_BACKOFF_MS * current.attempts),
                      updatedAt: now
                  },
                  $unset: { leaseOwner: '', leaseUntil: '', startedAt: '' }
              }
            : {
                  $set: {
                      status: 'failed',
                      error,
                      completedAt: now,
                      updatedAt: now
                  },
                  $unset: { leaseOwner: '', leaseUntil: '' }
              }
    );
}

export async function markStalledRunningJobs(
    staleMs: number,
    scope: { nodeId?: string; types?: JobType[] } = {}
) {
    const expired = {
        $expr: {
            $or: [
                { $lte: ['$leaseUntil', '$$NOW'] },
                { $lt: ['$lastHeartbeatAt', { $subtract: ['$$NOW', staleMs] }] }
            ]
        }
    };
    const cursor = collections.jobs.find({
        ...(scope.nodeId ? { nodeId: scope.nodeId } : {}),
        ...(scope.types ? { type: { $in: scope.types } } : {}),
        status: 'running',
        ...expired
    });
    for await (const job of cursor) {
        const shouldRetry = job.attempts < job.maxAttempts;
        const now = new Date();
        const result = await collections.jobs.updateOne(
            {
                _id: job._id,
                status: 'running',
                leaseOwner: job.leaseOwner,
                attempts: job.attempts,
                ...expired
            },
            shouldRetry
                ? {
                      $set: {
                          status: 'queued',
                          error: 'Job heartbeat stalled; re-queued',
                          runAfter: new Date(now.getTime() + RETRY_BACKOFF_MS),
                          updatedAt: now
                      },
                      $unset: { leaseOwner: '', leaseUntil: '', startedAt: '' }
                  }
                : {
                      $set: {
                          status: 'stalled',
                          error: 'Job heartbeat stalled',
                          completedAt: now,
                          updatedAt: now
                      },
                      $unset: { leaseOwner: '', leaseUntil: '' }
                  }
        );
        if (result.matchedCount && job.type === 'process_image_tiles') {
            await auditImageTileJob(job, shouldRetry ? 'RETRY_SCHEDULED' : 'FAILED', now, {
                reasonCode: 'WORKER_HEARTBEAT_STALLED',
                error: 'Job heartbeat stalled',
                changes: shouldRetry ? { nextRetryAt: now.getTime() + RETRY_BACKOFF_MS } : undefined
            });
        }
    }
}

export function imageTileUploadId(projectId: string, uploadId: string) {
    return createHash('sha256')
        .update(`image-tiles:${projectId}:${uploadId}`)
        .digest('hex')
        .slice(0, 24);
}

export class ImageTileLeaseLost extends Error {
    constructor() {
        super('Image tile job lease was lost.');
    }
}

export async function acceptImageTileUpload(input: {
    beforeAccept?: (session: ClientSession) => Promise<void>;
    id: string;
    nodeId: string;
    asset: Omit<AssetDocument, '_id' | 'id' | 'createdAt' | 'updatedAt'>;
    payload: ProcessImageTilesPayload;
}) {
    return db.client.withSession((session) =>
        session.withTransaction(async () => {
            const existing = await dbCol.assets.findDeepZoomUpload(input.id, session);
            if (existing) {
                if (
                    existing.projectId !== input.asset.projectId ||
                    existing.createdBy !== input.asset.createdBy ||
                    existing.url !== input.asset.url
                ) {
                    throw new Error('Conflicting image upload identity.');
                }
                return existing;
            }
            await input.beforeAccept?.(session);
            const asset = await dbCol.assets.insertDeepZoomUpload(input.id, input.asset, session);
            await enqueueJob({
                id: new ObjectId(input.id),
                nodeId: input.nodeId,
                type: 'process_image_tiles',
                payload: {
                    ...input.payload,
                    projectId: input.asset.projectId,
                    createdBy: input.asset.createdBy
                },
                session
            });
            return asset;
        })
    );
}

async function fenceLease(job: JobDocument, owner: string, session: ClientSession) {
    const now = new Date();
    const result = await collections.jobs.updateOne(
        {
            _id: job._id,
            status: 'running',
            leaseOwner: owner,
            attempts: job.attempts,
            $expr: { $gt: ['$leaseUntil', '$$NOW'] }
        },
        { $set: { updatedAt: now } },
        { session }
    );
    if (result.matchedCount !== 1) throw new ImageTileLeaseLost();
}

export async function updateImageTileAsset(
    job: JobDocument,
    owner: string,
    state: ImageDeepZoomAsset,
    fields: { previewUrl?: string; blurhash?: string } = {}
) {
    return db.client.withSession((session) =>
        session.withTransaction(async () => {
            await fenceLease(job, owner, session);
            const payload = job.payload as ProcessImageTilesPayload;
            if (!(await dbCol.assets.updateDeepZoomJob(payload.assetId, state, fields, session))) {
                throw new Error('Image asset is no longer available for processing.');
            }
        })
    );
}

export async function startImageTileJob(job: JobDocument, owner: string) {
    const payload = job.payload as ProcessImageTilesPayload;
    await updateImageTileAsset(job, owner, {
        schemaVersion: 1,
        width: payload.width,
        height: payload.height,
        status: 'processing'
    });
    await auditImageTileJob(job, 'STARTED', job.startedAt ?? new Date());
}

export async function completeImageTileJob(
    job: JobDocument,
    owner: string,
    state: ImageDeepZoomAsset,
    result: ProcessImageTilesResult
) {
    const now = new Date();
    await db.client.withSession((session) =>
        session.withTransaction(async () => {
            await fenceLease(job, owner, session);
            const payload = job.payload as ProcessImageTilesPayload;
            if (
                !(await dbCol.assets.updateDeepZoomJob(
                    payload.assetId,
                    state,
                    { previewUrl: result.previewFilename },
                    session
                ))
            ) {
                throw new Error('Image asset is no longer available for processing.');
            }
            await collections.jobs.updateOne(
                { _id: job._id },
                {
                    $set: {
                        status: 'completed',
                        result,
                        completedAt: now,
                        updatedAt: now
                    },
                    $unset: { leaseOwner: '', leaseUntil: '', error: '' }
                },
                { session }
            );
        })
    );
    await auditImageTileJob(job, 'COMPLETED', now, {
        changes: {
            result: {
                ...result,
                ...(state.status === 'ready' ? state.tiles : {})
            }
        }
    });
}

export async function failImageTileJob(
    job: JobDocument,
    owner: string,
    error: string,
    interrupted = false
) {
    const now = new Date();
    const retry = interrupted || job.attempts < job.maxAttempts;
    const runAfter = new Date(now.getTime() + RETRY_BACKOFF_MS * job.attempts);
    await db.client.withSession((session) =>
        session.withTransaction(async () => {
            await fenceLease(job, owner, session);
            const payload = job.payload as ProcessImageTilesPayload;
            const dimensions = {
                schemaVersion: 1 as const,
                width: payload.width,
                height: payload.height
            };
            await dbCol.assets.updateDeepZoomJob(
                payload.assetId,
                retry
                    ? { ...dimensions, status: 'queued' }
                    : {
                          ...dimensions,
                          status: 'failed',
                          error: 'Image processing failed. Please contact the project administrator.'
                      },
                {},
                session
            );
            await collections.jobs.updateOne(
                { _id: job._id },
                {
                    $set: {
                        status: retry ? 'queued' : 'failed',
                        error,
                        runAfter,
                        updatedAt: now,
                        ...(!retry ? { completedAt: now } : {})
                    },
                    $unset: { leaseOwner: '', leaseUntil: '', startedAt: '' },
                    // A controlled deployment restart must not exhaust the retry budget.
                    ...(interrupted ? { $inc: { attempts: -1 } } : {})
                },
                { session }
            );
        })
    );
    await auditImageTileJob(job, retry ? 'RETRY_SCHEDULED' : 'FAILED', now, {
        error,
        reasonCode: interrupted ? 'WORKER_SHUTDOWN' : 'IMAGE_PROCESSING_FAILED',
        changes: retry
            ? { nextRetryAt: runAfter.getTime(), retryBudgetPreserved: interrupted }
            : undefined
    });
}

/** A reaped final attempt must not leave the library permanently "processing". */
export async function reconcileStalledImageTiles(nodeId: string) {
    for await (const job of collections.jobs.find({
        nodeId,
        type: 'process_image_tiles',
        status: 'stalled',
        assetStateReconciled: { $ne: true }
    })) {
        await db.client.withSession((session) =>
            session.withTransaction(async () => {
                const current = await collections.jobs.updateOne(
                    { _id: job._id, status: 'stalled', assetStateReconciled: { $ne: true } },
                    { $set: { assetStateReconciled: true } },
                    { session }
                );
                if (!current.matchedCount) return;
                const payload = job.payload as ProcessImageTilesPayload;
                await dbCol.assets.updateDeepZoomJob(
                    payload.assetId,
                    {
                        schemaVersion: 1,
                        width: payload.width,
                        height: payload.height,
                        status: 'failed',
                        error: 'Image processing stopped after repeated worker interruptions.'
                    },
                    {},
                    session
                );
            })
        );
    }
}

export async function findAcceptedImageTileUpload(
    projectId: string,
    uploadId: string,
    createdBy: string
) {
    const asset = await dbCol.assets.findDeepZoomUpload(imageTileUploadId(projectId, uploadId));
    if (asset && (asset.projectId !== projectId || asset.createdBy !== createdBy))
        throw new Error('Conflicting image upload identity.');
    return asset;
}

export async function finalizeImageTileUpload(input: {
    beforeAccept?: (session: ClientSession) => Promise<void>;
    uploadId: string;
    projectId: string;
    createdBy: string;
    name: string;
    filename: string;
    sourcePath: string;
    mimeType: string;
    width: number;
    height: number;
    maxPixels: number;
    settings: ImageTileUploadSettings;
    folder?: string;
}) {
    const existing = await findAcceptedImageTileUpload(
        input.projectId,
        input.uploadId,
        input.createdBy
    );
    if (existing) return existing;
    if (basename(input.filename) !== input.filename)
        throw new Error('Invalid image source filename.');
    await mkdir(ASSET_DIR, { recursive: true });
    const temporary = await mkdtemp(join(ASSET_DIR, '.image-upload-'));
    const destination = join(ASSET_DIR, input.filename);
    try {
        const copied = join(temporary, 'source');
        await copyFile(input.sourcePath, copied);
        await link(copied, destination).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'EEXIST') throw error;
        });
    } catch (error) {
        const accepted = await findAcceptedImageTileUpload(
            input.projectId,
            input.uploadId,
            input.createdBy
        );
        if (accepted) return accepted;
        throw error;
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
    await publishAsset(input.filename, destination);
    const id = imageTileUploadId(input.projectId, input.uploadId);
    const size = (await stat(destination)).size;
    return acceptImageTileUpload({
        beforeAccept: input.beforeAccept,
        id,
        nodeId: input.settings.nodeId,
        asset: {
            projectId: input.projectId,
            name: input.name,
            url: input.filename,
            size,
            mimeType: input.mimeType,
            public: input.projectId === PUBLIC_ASSET_PROJECT_ID,
            createdBy: input.createdBy,
            ...(input.folder ? { folder: input.folder } : {}),
            deepZoom: {
                schemaVersion: 1,
                width: input.width,
                height: input.height,
                status: 'queued'
            }
        },
        payload: {
            assetId: id,
            sourceFilename: input.filename,
            sourceId: `img_${id}_v1`,
            width: input.width,
            height: input.height,
            maxPixels: input.maxPixels
        }
    });
}
