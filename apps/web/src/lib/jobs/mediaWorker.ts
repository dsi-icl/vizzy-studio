import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, stat, unlink, mkdtemp, rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { db } from '@repo/db';
import { projectLibraryCollections } from '@repo/db/project-library';

import { computeBlurhash, generateVariants } from '~/lib/serverAssetUtils';
import { ASSET_DIR, TMP_DIR } from '~/lib/serverVariables';
import { collections } from '~/server/collections';
import { startLibraryMaintenance } from '~/server/libraryMaintenance';
import { libraryReader } from '~/server/libraryStorage';

import { settleCleanup } from '../../server/drain';
import { holdProcessSlot } from '../../server/processSlot';
import { objectStore, videoKey } from '../assetStorage';
import { SharedUploads } from '../sharedUploads';
import { drainImageTextQueue } from './imageTextWorker';
import { mediaPool, adoptJobs, startWorkerPresence, videoInputs } from './mediaPool';
import { publishMedia, reconcileMedia, stageSource } from './mediaResults';
import {
    claimNextJob,
    completeJob,
    ensureJobIndexes,
    failJob,
    heartbeatJob,
    markStalledRunningJobs
} from './repo';
import type { JobDocument, ProcessImageAssetPayload, ProcessVideoAssetPayload } from './types';
import { videoEncoding } from './videoEncoding';

const FFMPEG_COMMAND = process.env.FFMPEG_PATH || 'ffmpeg';
const HEARTBEAT_INTERVAL_MS = 2_000;
const STALE_HEARTBEAT_MS = 2 * 60 * 1000;
const REAPER_INTERVAL_MS = 10_000;
const SWEEP_INTERVAL_MS = 5_000;

let workerNodeId: string;

let draining = false;
let shouldDrainAgain = false;
/** Aborted when the current worker stops; each start gets its own. */
let shutdown = new AbortController();
const pending = new Set<Promise<unknown>>();
function track(task: Promise<unknown>) {
    pending.add(task);
    void task
        .finally(() => pending.delete(task))
        .catch(() => console.warn('[MediaWorker] Background operation failed'));
}
function drainText() {
    if (!shutdown.signal.aborted) track(drainImageTextQueue(workerNodeId, shutdown.signal));
}

function getCleanString(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === 'undefined' || trimmed.toLowerCase() === 'null')
        return null;
    return trimmed;
}

async function resolveVideoSourcePath(payload: ProcessVideoAssetPayload): Promise<string> {
    const legacyPath = getCleanString(payload.sourcePath);
    if (legacyPath) return legacyPath;

    const sourceFilename = getCleanString(payload.sourceFilename);
    if (sourceFilename) return join(payload.pooled ? videoInputs : TMP_DIR, sourceFilename);

    const sourceExt = getCleanString(payload.sourceExt);
    if (sourceExt) return join(TMP_DIR, `${payload.uploadId}_raw${sourceExt}`);

    const prefix = `${payload.uploadId}_raw`;
    const candidates = await readdir(TMP_DIR);
    const match = candidates.find((entry) => entry.startsWith(prefix));
    if (match) return join(TMP_DIR, match);

    return join(TMP_DIR, `${payload.uploadId}_raw`);
}

async function processImageJob(job: JobDocument, dir: string) {
    const workerId = job.leaseOwner!;
    const payload = job.payload as ProcessImageAssetPayload;
    const sourcePath =
        getCleanString(payload.sourcePath) ??
        (await stageSource(payload.sourceFilename, ASSET_DIR, dir));
    const blurhash = await computeBlurhash(sourcePath);
    const sizes =
        payload.sourceExt === '.svg'
            ? []
            : await generateVariants(sourcePath, payload.uploadId, dir);
    await publishMedia(job, dir);
    await completeJob(job._id, workerId, {
        blurhash: blurhash ?? undefined,
        sizes: sizes.length > 0 ? sizes : undefined
    });
}

const FFMPEG_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const FFMPEG_PREVIEW_TIMEOUT_MS = 30 * 1000; // 30 seconds

function runFFmpegWithProgress(
    args: string[],
    onProgress: (progress: number) => void,
    duration: number
): Promise<{ code: number; stderr: string }> {
    return new Promise((resolve) => {
        const proc = spawn(FFMPEG_COMMAND, args);
        let stderr = '';
        let settled = false;

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try {
                proc.kill('SIGKILL');
            } catch {}
            resolve({
                code: 124,
                stderr: `${stderr}\n[MediaWorker] FFmpeg process timed out after ${FFMPEG_TIMEOUT_MS}ms`
            });
        }, FFMPEG_TIMEOUT_MS);

        proc.stderr.on('data', (d) => {
            const text = d.toString();
            stderr += text;
            const match = text.match(/time=(\d{2}):(\d{2}):(\d{2}\.\d{2})/);
            if (!match) return;
            const h = parseInt(match[1], 10);
            const m = parseInt(match[2], 10);
            const s = parseFloat(match[3]);
            const timeInSeconds = h * 3600 + m * 60 + s;
            const progress =
                duration > 0
                    ? Math.min(99, Math.round((timeInSeconds / duration) * 100))
                    : Math.min(99, Math.round(timeInSeconds));
            onProgress(progress);
        });
        proc.on('error', (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({
                code: 127,
                stderr: `[MediaWorker] FFmpeg unavailable at ${FFMPEG_COMMAND}: ${String(err?.message || err)}`
            });
        });
        proc.on('close', (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ code: code ?? 0, stderr });
        });
    });
}

async function extractVideoPreview(
    videoPath: string,
    outputPath: string,
    duration: number
): Promise<boolean> {
    const seekTo = Math.min(0.5, duration / 2);
    return new Promise((resolve) => {
        let settled = false;
        const proc = spawn(FFMPEG_COMMAND, [
            '-y',
            '-ss',
            seekTo.toString(),
            '-i',
            videoPath,
            '-frames:v',
            '1',
            '-q:v',
            '2',
            outputPath
        ]);
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try {
                proc.kill('SIGKILL');
            } catch {}
            resolve(false);
        }, FFMPEG_PREVIEW_TIMEOUT_MS);

        proc.on('error', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(false);
        });
        proc.on('close', (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(code === 0);
        });
    });
}

async function processVideoJob(job: JobDocument, dir: string) {
    const workerId = job.leaseOwner!;
    const payload = job.payload as ProcessVideoAssetPayload;
    const sourcePath = payload.pooled
        ? await stageSource(payload.sourceFilename, videoInputs, dir, true)
        : await resolveVideoSourcePath(payload);
    const outputPath = getCleanString(payload.outputPath) ?? join(dir, `${payload.uploadId}.mp4`);
    const previewPath = getCleanString(payload.previewPath) ?? join(dir, `${payload.uploadId}.jpg`);
    const sourceExists = await stat(sourcePath)
        .then((s) => s.isFile())
        .catch(() => false);
    if (!sourceExists) {
        throw new Error(`Video source file not found: ${sourcePath}`);
    }

    let lastProgressAt = 0;
    const result = await runFFmpegWithProgress(
        ['-y', '-i', sourcePath, ...videoEncoding, outputPath],
        (progress) => {
            // Numeric layer IDs are scoped to a slide. Only the upload ID identifies
            // this transcode across gateways. Unknown duration has no percentage.
            const now = Date.now();
            const report = payload.pooled && payload.duration > 0 && now - lastProgressAt >= 1000;
            if (report) lastProgressAt = now;
            void heartbeatJob(job._id, workerId, progress)
                .then(async (owned) => {
                    if (owned && report)
                        await projectLibraryCollections(db).assets.updateOne(
                            {
                                url: payload.uploadId + '.mp4',
                                mediaProcessing: true,
                                deletedAt: null
                            },
                            { $max: { mediaProgress: Math.max(0, Math.min(99, progress)) } }
                        );
                })
                .catch(() => {});
        },
        payload.duration
    );

    if (result.code !== 0) {
        throw new Error(`FFmpeg transcode failed (source=${sourcePath}): ${result.stderr}`);
    }

    let blurhash: string | undefined;
    let sizes: number[] | undefined;
    const probe =
        process.env.FFPROBE_PATH ||
        (process.env.FFMPEG_PATH ? join(dirname(FFMPEG_COMMAND), 'ffprobe') : 'ffprobe');
    const { stdout } = await promisify(execFile)(
        probe,
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', outputPath],
        { timeout: 15000, windowsHide: true }
    );
    const duration = Number(stdout.trim());
    if (!Number.isFinite(duration) || duration <= 0) throw Error('Invalid encoded video duration');
    const previewOk = await extractVideoPreview(outputPath, previewPath, duration);
    if (previewOk) {
        const hash = await computeBlurhash(previewPath);
        blurhash = hash ?? undefined;
        const generated = await generateVariants(previewPath, payload.uploadId, dir);
        sizes = generated.length > 0 ? generated : undefined;
    }

    if (!previewOk) await unlink(previewPath).catch(() => {});
    await publishMedia(job, dir);
    const accepted = await completeJob(job._id, workerId, {
        blurhash,
        sizes,
        duration,
        ...(previewOk ? { previewFilename: `${payload.uploadId}.jpg` } : {})
    });

    // Only remove raw source after successful transcode so retries remain possible on failure.
    if (accepted && !payload.keepOriginal) {
        if (payload.pooled) await objectStore()?.remove(videoKey(payload.sourceFilename));
        await unlink(sourcePath).catch(() => {});
    }
}

async function processJob(job: JobDocument) {
    const workerId = job.leaseOwner!;
    let dir: string | undefined;
    const heartbeats = setInterval(() => {
        void heartbeatJob(job._id, workerId).catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);

    try {
        dir = await mkdtemp(join(ASSET_DIR, '.processing-'));
        if (job.type === 'process_image_asset') {
            await processImageJob(job, dir);
            return;
        }
        if (job.type === 'process_video_asset') {
            await processVideoJob(job, dir);
            return;
        }
        throw new Error('Unsupported job type');
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await failJob(job._id, workerId, message);
    } finally {
        clearInterval(heartbeats);
        if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
}

async function drainQueue() {
    if (shutdown.signal.aborted) return;
    if (draining) {
        shouldDrainAgain = true;
        return;
    }

    draining = true;
    try {
        while (!shutdown.signal.aborted) {
            const job = await claimNextJob(randomUUID(), [workerNodeId, hostname()]);
            if (!job) break;
            await processJob(job);
        }
    } catch {
        console.warn('[MediaWorker] Queue unavailable, retrying');
    } finally {
        draining = false;
        if (shouldDrainAgain) {
            shouldDrainAgain = false;
            track(drainQueue());
        }
    }
}

function startSignalWatcher() {
    const stream = collections.jobs.watch(
        [
            {
                $match: {
                    operationType: { $in: ['insert', 'update', 'replace'] }
                }
            }
        ],
        { fullDocument: 'updateLookup' }
    );

    stream.on('change', (change) => {
        if (!('fullDocument' in change)) return;
        const job = change.fullDocument as JobDocument | undefined;
        if (!job) return;
        if (job.status === 'queued' && job.type === 'recognize_image_text') {
            drainText();
            return;
        }
        if (job.status === 'queued') {
            track(drainQueue());
        }
    });
    stream.on('error', (err) => {
        console.error('[MediaWorker] Job change stream error:', err);
    });
    return stream;
}

/**
 * Run this gateway's media worker, one per process. A dev server reload replaces the worker from
 * freshly evaluated modules only after the earlier one stopped claiming jobs and settled the jobs
 * it had claimed. Resolves once the worker runs.
 */
export async function startMediaWorker() {
    const { stop, started } = holdProcessSlot('__vizzyMediaWorker', 'MediaWorker', runMediaWorker);
    await started;
    return stop;
}

async function runMediaWorker() {
    shutdown = new AbortController();
    await ensureJobIndexes();
    workerNodeId = await mediaPool();
    const leave = startWorkerPresence('media', workerNodeId);
    const timers: ReturnType<typeof setInterval>[] = [];
    const stopLibrary = startLibraryMaintenance(db, workerNodeId, libraryReader(ASSET_DIR));
    const { wakeMediaIndexer, stopMediaIndexer } = await import('~/server/workspace/mediaIndexer');
    const bucket = objectStore();
    if (bucket) {
        const uploads = new SharedUploads(db, bucket);
        const collect = () =>
            uploads
                .deleteExpired()
                .catch(() => console.warn('[MediaWorker] Temporary upload cleanup deferred'));
        track(collect());
        timers.push(setInterval(() => track(collect()), 60000));
    }
    let sweeping = false;
    const sync = async () => {
        if (sweeping) return;
        sweeping = true;
        try {
            await reconcileMedia(db, [workerNodeId, hostname()], ASSET_DIR);
            wakeMediaIndexer();
            await adoptJobs(workerNodeId);
        } catch {
            console.warn('[MediaWorker] Recovery sweep will retry');
        } finally {
            sweeping = false;
        }
    };
    track(sync());
    timers.push(setInterval(() => track(sync()), 10000));
    const watcher = startSignalWatcher();
    drainText();
    timers.push(
        setInterval(() => {
            drainText();
            track(drainQueue());
        }, SWEEP_INTERVAL_MS)
    );
    timers.push(
        setInterval(() => {
            track(
                markStalledRunningJobs(STALE_HEARTBEAT_MS, {
                    types: ['process_image_asset', 'process_video_asset', 'recognize_image_text']
                }).catch(() => console.warn('[MediaWorker] Lease recovery will retry'))
            );
        }, REAPER_INTERVAL_MS)
    );

    track(drainQueue());
    return async () => {
        shutdown.abort();
        for (const timer of timers) clearInterval(timer);
        await settleCleanup([
            () => watcher.close(),
            stopMediaIndexer,
            stopLibrary,
            leave,
            ...Array.from(pending, (task) => () => task)
        ]);
    };
}
