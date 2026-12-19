import { mkdir, copyFile, open, unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';

import { db } from '@repo/db';
import { cleanFolderPath, isFolderPath } from '@repo/db/media-folders';
import { env } from '@repo/env';
import { createFileRoute } from '@tanstack/react-router';
import { FileStore } from '@tus/file-store';
import { Server } from '@tus/server';
import { ObjectId, type ClientSession } from 'mongodb';

import {
    ASSET_MIME_TYPES,
    SUPPORTED_FONT_EXTS,
    SUPPORTED_IMAGE_EXTS,
    SUPPORTED_VIDEO_EXTS
} from '~/lib/assetMime';
import { assetKey, publishAsset, objectStore, videoKey, assetReader } from '~/lib/assetStorage';
import { PUBLIC_ASSET_PROJECT_ID } from '~/lib/constants';
import { readImageTileUploadSettings } from '~/lib/jobs/imageTileRuntime';
import { mediaPool, videoInput } from '~/lib/jobs/mediaPool';
import { finalizeImageTileUpload, findAcceptedImageTileUpload, enqueueJob } from '~/lib/jobs/repo';
import { jobSignalBus } from '~/lib/jobs/signalBus';
import { readImageUploadPolicy, inspectNewImageUpload } from '~/lib/serverAssetUtils';
import { UPLOAD_DIR, ASSET_DIR } from '~/lib/serverVariables';
import { SharedUploads } from '~/lib/sharedUploads';
import {
    validateUploadToken,
    grantDigest,
    validateGrantDigest,
    uploadTransfers
} from '~/lib/uploadTokens';
import { logAuditDenied, logAuditFailure, logAuditSuccess } from '~/server/audit';
import { dbCol } from '~/server/collections';
import { ocrEligible } from '~/server/imageTextPolicy';
import { imageTextStamp } from '~/server/librarySearch';
import {
    buildRateLimitSubjectKey,
    checkRateLimit,
    getClientIpFromHeaders
} from '~/server/rateLimit';
import { uploaderMayUse } from '~/server/uploadAccess';

const STRICT_BLOCKING = !['0', 'false', 'off', 'no'].includes(
    (process.env.STRICT_BLOCKING || 'true').toLowerCase()
);

type DetectedType = 'image' | 'video' | 'woff2' | null;

function detectMediaType(bytes: Uint8Array): DetectedType {
    const len = bytes.length;

    // JPEG: FF D8 FF
    if (len >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image';
    // PNG: 89 50 4E 47
    if (
        len >= 4 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47
    )
        return 'image';
    // GIF: 47 49 46
    if (len >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image';
    // WebP: RIFF????WEBP
    if (
        len >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    )
        return 'image';
    // BMP: 42 4D
    if (len >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image';
    // MP4/MOV: 'ftyp' box at offset 4
    if (
        len >= 8 &&
        bytes[4] === 0x66 &&
        bytes[5] === 0x74 &&
        bytes[6] === 0x79 &&
        bytes[7] === 0x70
    )
        return 'video';
    // WebM: 1A 45 DF A3
    if (
        len >= 4 &&
        bytes[0] === 0x1a &&
        bytes[1] === 0x45 &&
        bytes[2] === 0xdf &&
        bytes[3] === 0xa3
    )
        return 'video';
    // WOFF2: 77 4F 46 32 ('wOF2')
    if (
        len >= 4 &&
        bytes[0] === 0x77 &&
        bytes[1] === 0x4f &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x32
    )
        return 'woff2';
    return null;
}

async function readHeaderBytes(filePath: string, size = 12): Promise<Uint8Array> {
    const file = await open(filePath, 'r');
    try {
        const buffer = Buffer.allocUnsafe(size);
        const { bytesRead } = await file.read(buffer, 0, size, 0);
        return new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead);
    } finally {
        await file.close();
    }
}

const MAX_UPLOAD_SIZE = 2 * 1024 * 1024 * 1024; // 2 GB

function identity(owner: { projectId: string; userEmail: string }, key: string) {
    return grantDigest(JSON.stringify([owner.projectId, owner.userEmail, key]));
}
let shared: SharedUploads | undefined;
let tusServer: Server | undefined;
const options: Omit<ConstructorParameters<typeof Server>[0], 'datastore'> = {
    path: '/api/uploads',
    maxSize: MAX_UPLOAD_SIZE,
    // Reverse proxies may terminate TLS before reaching the app process.
    // Emit same-origin relative upload URLs to avoid mixed-content redirects
    // (https page following an http Location header).
    respectForwardedHeaders: true,
    generateUrl: (_req, { path, id }) => `${path}/${id}`,

    async onIncomingRequest(req, id) {
        if (req.method !== 'PATCH') return;
        const owner = await uploadTransfers.checkPatch(id, tusServer!.datastore);
        if (!(await uploaderMayUse(owner)))
            throw { status_code: 403, body: 'You can no longer upload to this project' };
    },
    async onUploadCreate(req, upload) {
        const uploaderIp = getClientIpFromHeaders(req.headers);
        const rate = checkRateLimit({
            subjectKey: buildRateLimitSubjectKey({ ip: uploaderIp })
        });
        if (!rate.allowed) {
            console.warn(`[Tus] Upload creation rate limited for IP: ${uploaderIp}`);
            throw { status_code: 429, body: 'Upload creation rate limit exceeded' };
        }

        const uploadToken = upload.metadata?.uploadToken;
        if (!uploadToken) {
            throw { status_code: 401, body: 'Missing upload token' };
        }
        const tokenData = await validateUploadToken(uploadToken);
        if (!tokenData) {
            throw { status_code: 401, body: 'Invalid or expired upload token' };
        }
        if (!(await uploaderMayUse(tokenData)))
            throw { status_code: 403, body: 'You can no longer upload to this project' };
        if (
            upload.metadata?.kind === 'data' &&
            (tokenData.projectId === PUBLIC_ASSET_PROJECT_ID || !upload.size)
        )
            throw { status_code: 400, body: 'Data files require a project and nonempty content' };
        const metadata: Record<string, string | null> = {
            ...upload.metadata,
            acceptedTransfer: '1',
            grantDigest: grantDigest(uploadToken)
        };
        delete metadata.uploadToken;
        delete metadata.resumeIdentity;
        if (metadata.resumeKey && /^[a-f0-9]{64}$/.test(metadata.resumeKey))
            metadata.resumeIdentity = identity(tokenData, metadata.resumeKey);
        delete metadata.resumeKey;
        if (!(await uploadTransfers.accept(upload.id, grantDigest(uploadToken), tokenData)))
            throw { status_code: 401, body: 'Upload link expired or closed' };
        return { metadata };
    },
    async onUploadFinish(req, upload) {
        const tusFilePath = join(
            UPLOAD_DIR,
            shared ? upload.id + '-' + crypto.randomUUID() : upload.id
        );
        let renew: ReturnType<typeof setInterval> | undefined;
        const uploaderIp = getClientIpFromHeaders(req.headers);

        let retainTusSource = false;
        const auditExecutionContext = {
            surface: 'http' as const,
            operation: 'tus.onUploadFinish',
            method: 'POST',
            path: '/api/uploads/$',
            ip: uploaderIp
        };

        try {
            const originalName = upload.metadata?.filename ?? upload.id;
            const ext = extname(originalName).toLowerCase();
            const numericId = parseInt(upload.metadata?.numericId ?? '0') || 0;
            const duration = parseFloat(upload.metadata?.duration ?? '0') || 0;
            // The folder chosen in the upload sheet; a path that is not valid leaves it Unfiled.
            const folder = cleanFolderPath(upload.metadata?.folder ?? '');
            const inFolder = isFolderPath(folder) ? { folder } : {};

            // Resolve project identity from the upload token only.
            const uploadToken = upload.metadata?.grantDigest;
            if (!uploadToken) {
                await logAuditDenied({
                    action: 'UPLOAD_FINALIZE_DENIED',
                    resourceType: 'upload_token',
                    resourceId: upload.id,
                    reasonCode: 'MISSING_UPLOAD_TOKEN',
                    authContext: { guest: true },
                    executionContext: auditExecutionContext
                });
                console.warn('[Tus] Upload rejected: missing upload token');
                throw new Error('Missing upload token');
            }
            const currentOwner = () =>
                upload.metadata?.acceptedTransfer
                    ? uploadTransfers.touch(upload.id, uploadToken)
                    : validateGrantDigest(uploadToken);
            const requireAccepted = async () => {
                if (!(await currentOwner())) throw Error('Upload expired or cancelled');
            };
            const beforeAccept = (session: ClientSession) =>
                upload.metadata?.acceptedTransfer
                    ? uploadTransfers.commit(upload.id, uploadToken, session)
                    : requireAccepted();
            const tokenData = await currentOwner();
            if (!tokenData) {
                await logAuditDenied({
                    action: 'UPLOAD_FINALIZE_DENIED',
                    resourceType: 'upload_token',
                    resourceId: upload.id,
                    reasonCode: 'INVALID_UPLOAD_TOKEN',
                    authContext: { guest: true },
                    executionContext: auditExecutionContext
                });
                console.warn('[Tus] Upload rejected: invalid or expired token');
                throw new Error('Invalid or expired upload token');
            }
            if (!(await uploaderMayUse(tokenData))) {
                await logAuditDenied({
                    action: 'UPLOAD_FINALIZE_DENIED',
                    actorId: tokenData.userEmail,
                    projectId: tokenData.projectId,
                    resourceType: 'upload_token',
                    resourceId: upload.id,
                    reasonCode: 'UPLOAD_ACCESS_REVOKED',
                    authContext: { guest: true },
                    executionContext: auditExecutionContext
                });
                throw new Error('You can no longer upload to this project');
            }
            const projectId = tokenData.projectId;
            const userEmail = tokenData.userEmail;

            const uploadFinalizeRate = checkRateLimit({
                subjectKey: buildRateLimitSubjectKey({
                    actorId: userEmail,
                    ip: uploaderIp
                })
            });
            if (!uploadFinalizeRate.allowed) {
                await logAuditDenied({
                    action: 'UPLOAD_FINALIZE_DENIED',
                    actorId: userEmail,
                    projectId,
                    resourceType: 'upload_token',
                    resourceId: upload.id,
                    reasonCode: 'RATE_LIMITED',
                    authContext: { user: { email: userEmail, role: 'user' } },
                    executionContext: auditExecutionContext,
                    changes: { retryAfterMs: uploadFinalizeRate.retryAfterMs }
                });
                throw new Error('Upload finalize rate limit exceeded');
            }

            // A successful Deep Zoom finalize is idempotent even after its Tus
            // source was cleaned or the new-upload gate has since been closed.
            if (await findAcceptedImageTileUpload(projectId, upload.id, userEmail)) {
                await shared?.finish(upload.id);
                return {};
            }

            if (shared) {
                if (!(await shared.renew(upload.id))) throw Error('Upload no longer pending');
                renew = setInterval(
                    () =>
                        void shared
                            ?.renew(upload.id)
                            .catch(() => console.warn('Upload renewal failed')),
                    30000
                );
                const existing = await dbCol.assets.findOne({
                    projectId: new ObjectId(projectId),
                    createdBy: userEmail,
                    url: {
                        $in: [
                            upload.id + ext,
                            upload.id + '.mp4',
                            upload.id + '.bin',
                            upload.id + '.woff2'
                        ]
                    }
                });
                if (existing) {
                    await shared.finish(upload.id);
                    return {
                        headers: {
                            'X-Vizzy-Media-State': existing.mediaProcessing ? 'processing' : 'ready'
                        }
                    };
                }
                await mkdir(UPLOAD_DIR, { recursive: true });
                await shared.materialize(upload.id, tusFilePath);
                await requireAccepted();
            }
            const isData = upload.metadata?.kind === 'data';
            const keepOriginal =
                upload.metadata?.keepVideoOriginal === 'yes' &&
                projectId !== PUBLIC_ASSET_PROJECT_ID &&
                !isData;
            if (isData && (projectId === PUBLIC_ASSET_PROJECT_ID || !upload.size))
                throw Error('Invalid project data file');
            // Detect type via magic bytes
            const headerBytes = await readHeaderBytes(tusFilePath, 48);
            const detectedType = detectMediaType(headerBytes);

            const isImage =
                !isData &&
                (detectedType === 'image' ||
                    (detectedType === null &&
                        SUPPORTED_IMAGE_EXTS.has(ext) &&
                        !SUPPORTED_VIDEO_EXTS.has(ext)));
            const isVideo =
                !isData &&
                (detectedType === 'video' ||
                    (detectedType === null &&
                        SUPPORTED_VIDEO_EXTS.has(ext) &&
                        !SUPPORTED_IMAGE_EXTS.has(ext)));
            const isFontWoff2 =
                detectedType === 'woff2' || (detectedType === null && SUPPORTED_FONT_EXTS.has(ext));

            let assetFilename: string | null = null;
            let previewFilename: string | null = null;
            let blurhash: string | null = null;
            let mimeType: string | null = null;
            let sizes: number[] = [];
            let tiledAsset: Awaited<ReturnType<typeof finalizeImageTileUpload>> | null = null;

            if (isData) {
                assetFilename = upload.id + '.bin';
                mimeType = 'application/octet-stream';
                const store = objectStore();
                if (store) await store.file(assetKey(assetFilename), tusFilePath);
                else await copyFile(tusFilePath, join(ASSET_DIR, assetFilename));
            } else if (isImage) {
                // ── Image: copy with upload.id-based name ──
                assetFilename = `${upload.id}${ext}`;
                const finalPath = join(ASSET_DIR, assetFilename);
                mimeType = ASSET_MIME_TYPES[ext] ?? `image/${ext.slice(1)}`;
                const policy = readImageUploadPolicy(env);
                const plan = await inspectNewImageUpload(tusFilePath, policy);
                if (plan.kind === 'deep-zoom' && policy.enabled) {
                    const settings = readImageTileUploadSettings(env);
                    retainTusSource = true;
                    tiledAsset = await finalizeImageTileUpload({
                        beforeAccept,
                        uploadId: upload.id,
                        projectId,
                        createdBy: userEmail,
                        name: originalName,
                        filename: assetFilename,
                        sourcePath: tusFilePath,
                        mimeType,
                        width: plan.width,
                        height: plan.height,
                        maxPixels: policy.maxPixels,
                        settings,
                        ...inFolder
                    });
                    // Asset + job are durable together. The tiled branch never
                    // waits for slicing, even with legacy STRICT_BLOCKING on.
                    retainTusSource = false;
                } else {
                    await copyFile(tusFilePath, finalPath);
                    await publishAsset(assetFilename, finalPath);
                    await requireAccepted();
                    const imageJobId = await enqueueJob({
                        nodeId: await mediaPool(),
                        type: 'process_image_asset',
                        payload: {
                            uploadId: upload.id,
                            sourceExt: ext,
                            sourceFilename: assetFilename
                        }
                    });
                    if (STRICT_BLOCKING) {
                        const imageJob = await jobSignalBus.waitForTerminal(imageJobId);
                        if (imageJob.status !== 'completed') {
                            throw new Error(imageJob.error || 'Image processing job failed');
                        }
                        const result = imageJob.result as
                            | { blurhash?: string; sizes?: number[] }
                            | undefined;
                        blurhash = result?.blurhash ?? null;
                        sizes = result?.sizes ?? [];
                    }
                }
            } else if (isVideo) {
                // ── Video: transcode + generate preview ──
                assetFilename = `${upload.id}.mp4`;
                const rawPath = await videoInput(`${upload.id}_raw${ext}`);
                previewFilename = `${upload.id}.jpg`;

                const store = objectStore();
                if (store) await store.file(videoKey(upload.id + '_raw' + ext), tusFilePath);
                else await copyFile(tusFilePath, rawPath);

                await requireAccepted();
                const videoJobId = await enqueueJob({
                    nodeId: await mediaPool(),
                    type: 'process_video_asset',
                    payload: {
                        uploadId: upload.id,
                        sourceFilename: `${upload.id}_raw${ext}`,
                        sourceExt: ext,
                        duration,
                        numericId,
                        keepOriginal,
                        pooled: true
                    }
                });
                if (STRICT_BLOCKING) {
                    const videoJob = await jobSignalBus.waitForTerminal(videoJobId);
                    if (videoJob.status !== 'completed') {
                        throw new Error(videoJob.error || 'Video processing job failed');
                    }
                    const result = videoJob.result as
                        | { blurhash?: string; sizes?: number[]; previewFilename?: string }
                        | undefined;
                    blurhash = result?.blurhash ?? null;
                    sizes = result?.sizes ?? [];
                    previewFilename = result?.previewFilename ?? previewFilename;
                }

                mimeType = ASSET_MIME_TYPES['.mp4'];
            } else if (isFontWoff2) {
                assetFilename = `${upload.id}.woff2`;
                const finalPath = join(ASSET_DIR, assetFilename);
                await copyFile(tusFilePath, finalPath);
                await publishAsset(assetFilename, finalPath);
                mimeType = ASSET_MIME_TYPES['.woff2'];
            } else {
                throw new Error(
                    `Unsupported upload type: name=${originalName}, ext=${ext}, uploadId=${upload.id}`
                );
            }

            // ── Create asset record in DB ──
            if (assetFilename) {
                const fileSize =
                    (await assetReader(ASSET_DIR).size(assetFilename)) ?? upload.size ?? 0;

                const isPublicAsset = projectId === PUBLIC_ASSET_PROJECT_ID;

                const created =
                    tiledAsset ??
                    (await db.client.withSession((session) =>
                        session.withTransaction(async () => {
                            await beforeAccept(session);
                            return dbCol.assets.insert(
                                {
                                    projectId,
                                    name: originalName,
                                    url: assetFilename,
                                    ...(isVideo && keepOriginal
                                        ? {
                                              videoOriginal: {
                                                  file: upload.id + '_raw' + ext,
                                                  bytes: upload.size!
                                              }
                                          }
                                        : {}),
                                    size: fileSize,
                                    ...(isVideo && Number.isFinite(duration) && duration > 0
                                        ? { duration }
                                        : {}),
                                    mimeType,
                                    blurhash,
                                    previewUrl: previewFilename ?? undefined,
                                    sizes: sizes.length > 0 ? sizes : undefined,
                                    ...(!STRICT_BLOCKING && (isImage || isVideo)
                                        ? { mediaProcessing: true }
                                        : {}),
                                    public: isPublicAsset,
                                    createdBy: userEmail,
                                    ...inFolder
                                },
                                session
                            );
                        })
                    ));
                if (!isPublicAsset && !tiledAsset && !created.mediaProcessing) {
                    const { wakeMediaIndexer } = await import('~/server/workspace/mediaIndexer');
                    wakeMediaIndexer();
                }
                // Standard images have a local original and a persisted ID here in
                // both STRICT_BLOCKING modes. Never join the OCR job to upload success.
                if (isImage && !tiledAsset && ocrEligible(created)) {
                    void enqueueJob({
                        type: 'recognize_image_text',
                        nodeId: await mediaPool(),
                        payload: { assetId: created.id },
                        maxAttempts: 3,
                        sourceVersion: imageTextStamp({
                            ...created,
                            _version: dbCol.assets.currentVersion
                        })
                    }).catch(() => console.warn('[OCR] Could not queue asset', created.id));
                }
                await logAuditSuccess({
                    action: 'UPLOAD_FINALIZED',
                    actorId: userEmail,
                    projectId,
                    resourceType: 'asset',
                    resourceId: created.id,
                    changes: {
                        name: originalName,
                        url: assetFilename,
                        mimeType,
                        public: isPublicAsset
                    }
                });

                // Broadcast to all editors on this project via bus bridge
                console.log(
                    `[Tus] Broadcasting asset_added: bridge=${!!process.__BROADCAST_ASSET_ADDED__}, projectId=${projectId}`
                );
                if (process.__BROADCAST_ASSET_ADDED__) {
                    process.__BROADCAST_ASSET_ADDED__(projectId, {
                        id: created.id,
                        name: originalName,
                        url: assetFilename,
                        size: fileSize,
                        mimeType: mimeType ?? undefined,
                        blurhash: blurhash ?? undefined,
                        previewUrl: previewFilename ?? undefined,
                        sizes: sizes.length > 0 ? sizes : undefined,
                        deepZoom: created.deepZoom,
                        createdAt: String(Date.now()),
                        createdBy: userEmail
                    });
                }

                console.log(
                    `[Tus] Asset created: ${assetFilename} (blurhash: ${blurhash ? 'yes' : 'no'}, sizes: [${sizes.join(', ')}])`
                );
                const state =
                    created.mediaProcessing ||
                    (created.deepZoom && created.deepZoom.status !== 'ready')
                        ? 'processing'
                        : 'ready';
                await shared?.finish(upload.id);
                return { headers: { 'X-Vizzy-Media-State': state } };
            }

            return {};
        } catch (err) {
            if (process.env.VIZZY_S3_ENDPOINT) retainTusSource = true;
            await logAuditFailure({
                action: 'UPLOAD_FINALIZE_FAILED',
                resourceType: 'asset',
                resourceId: upload.id,
                error: err instanceof Error ? err.message : String(err),
                authContext: { guest: true },
                executionContext: auditExecutionContext
            });
            console.error('[Tus] onUploadFinish error:', err);
            throw err instanceof Error ? err : new Error(String(err));
        } finally {
            clearInterval(renew);
            // Clean up the raw tus upload (keep .json metadata for reference)
            if (shared || !retainTusSource) await unlink(tusFilePath).catch(() => {});
        }
    }
};
async function handleTus({ request }: { request: Request }) {
    if (!tusServer) {
        const store = objectStore();
        shared = store ? new SharedUploads(db, store) : undefined;
        tusServer = new Server({
            ...options,
            datastore: shared ?? new FileStore({ directory: UPLOAD_DIR })
        });
        uploadTransfers.cleanupOnCompletion(tusServer);
    }
    if (request.method === 'POST' && new URL(request.url).pathname === '/api/uploads/resume') {
        if (!shared) return Response.json({});
        const body = await request.json().catch(() => null);
        if (
            typeof body?.token !== 'string' ||
            typeof body.key !== 'string' ||
            !/^[a-f0-9]{64}$/.test(body.key)
        )
            return new Response(null, { status: 400 });
        const owner = await validateUploadToken(body.token);
        if (!owner) return new Response(null, { status: 401 });
        if (!(await uploaderMayUse(owner))) return new Response(null, { status: 403 });
        const id = await shared.resume(identity(owner, body.key), grantDigest(body.token));
        if (id === false) return new Response(null, { status: 409 });
        return Response.json({ id });
    }
    return tusServer.handleWeb(request);
}

export const Route = createFileRoute('/api/uploads/$')({
    server: {
        handlers: {
            ANY: handleTus
        }
    }
});
