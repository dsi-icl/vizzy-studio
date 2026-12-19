import type { ObjectId } from 'mongodb';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'stalled';
export type JobType =
    | 'process_image_asset'
    | 'process_video_asset'
    | 'process_image_tiles'
    | 'recognize_image_text';
export interface ImageTextPayload {
    assetId: string;
}
export interface ImageTextResult {
    ocr: 'skipped' | 'empty' | 'indexed' | 'cached';
    /** Why the image was not read, shown on the Processing page. */
    reason?: string;
}

export interface ProcessImageTilesPayload {
    assetId: string;
    // Snapshot upload attribution so audits remain linked even if the asset is removed.
    // Optional for jobs accepted before this context was stored.
    projectId?: string;
    createdBy?: string;
    sourceFilename: string;
    sourceId: string;
    width: number;
    height: number;
    maxPixels: number;
}

export interface ProcessImageTilesResult {
    sourceId: string;
    previewFilename: string;
    reused: boolean;
}

export interface ProcessImageAssetPayload {
    uploadId: string;
    sourceExt: string;
    sourceFilename: string;
    /** @deprecated Legacy field — use sourceFilename instead */
    sourcePath?: string;
}

export interface ProcessVideoAssetPayload {
    uploadId: string;
    sourceFilename: string;
    sourceExt: string;
    pooled?: boolean;
    keepOriginal?: boolean;
    reencodeOf?: string;
    duration: number;
    numericId: number;
    /** @deprecated Legacy field — use sourceFilename instead */
    sourcePath?: string;
    /** @deprecated Legacy field */
    outputPath?: string;
    /** @deprecated Legacy field */
    previewPath?: string;
}

export interface ProcessImageAssetResult {
    blurhash?: string;
    sizes?: number[];
}

export interface ProcessVideoAssetResult {
    duration?: number;
    blurhash?: string;
    sizes?: number[];
    previewFilename?: string;
}

export type JobPayload =
    | ProcessImageAssetPayload
    | ProcessVideoAssetPayload
    | ProcessImageTilesPayload
    | ImageTextPayload;
export type JobResult =
    | ProcessImageAssetResult
    | ProcessVideoAssetResult
    | ProcessImageTilesResult
    | ImageTextResult;

export interface JobDocument {
    _id: ObjectId;
    nodeId: string;
    type: JobType;
    status: JobStatus;
    payload: JobPayload;
    result?: JobResult;
    error?: string;
    attempts: number;
    maxAttempts: number;
    runAfter: Date;
    leaseOwner?: string;
    leaseUntil?: Date;
    startedAt?: Date;
    completedAt?: Date;
    lastHeartbeatAt?: Date;
    lastProgressAt?: Date;
    createdAt: Date;
    updatedAt: Date;
    assetStateReconciled?: boolean;
    assetStateRetryAt?: Date;
    sourceVersion?: string;
}
