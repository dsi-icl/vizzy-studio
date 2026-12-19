import { randomUUID } from 'node:crypto';

import { db } from '@repo/db';

import { ASSET_DIR } from '~/lib/serverVariables';
import { indexUploadedImage } from '~/server/libraryOcr';
import { libraryReader } from '~/server/libraryStorage';

import { imageTextFailure } from './imageTextFailure';
import { claimNextJob, completeJob, failJob, heartbeatJob } from './repo';

let running = false;

// A separate, single-consumer queue prevents OCR from holding up the media
// worker (including uploads that wait for ordinary image processing).
export async function drainImageTextQueue(nodeId: string, signal?: AbortSignal) {
    if (running) return;
    running = true;
    try {
        while (!signal?.aborted) {
            const owner = randomUUID();
            const job = await claimNextJob(owner, nodeId, ['recognize_image_text']);
            if (!job) break;
            const timer = setInterval(() => {
                void heartbeatJob(job._id, owner).catch(() =>
                    console.warn('[OCR] Heartbeat failed', job._id)
                );
            }, 5000);
            try {
                if (!('assetId' in job.payload)) throw new Error('Missing asset ID');
                const ocr = await indexUploadedImage(
                    db,
                    job.payload.assetId,
                    libraryReader(ASSET_DIR)
                );
                await completeJob(job._id, owner, { ocr });
            } catch (error) {
                const assetId = 'assetId' in job.payload ? job.payload.assetId : 'unknown';
                console.warn('[OCR] Image text failed for asset', assetId, 'job', job._id, error);
                await failJob(job._id, owner, imageTextFailure(error));
            } finally {
                clearInterval(timer);
            }
        }
    } catch {
        console.warn('[OCR] Queue unavailable. The next media sweep will check again.');
    } finally {
        running = false;
    }
}
