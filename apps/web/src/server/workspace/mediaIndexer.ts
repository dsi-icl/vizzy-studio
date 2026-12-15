import { assetReader, objectStore } from '~/lib/assetStorage';
import { ASSET_DIR } from '~/lib/serverVariables';
import { collections, dbCol } from '~/server/collections';

import { indexUpload } from './library';
import { repository } from './store';

// At most one scan per worker. A new owner fences a scan that outlives its lease.
export async function indexNextUpload(id?: string) {
    const token = crypto.randomUUID();
    const row = await dbCol.assets.claimMediaIndex(token, id);
    if (!row) return false;
    const controller = new AbortController();
    const timer = setInterval(() => {
        void dbCol.assets
            .renewMediaIndex(row.id, token)
            .then((ok) => {
                if (!ok) controller.abort();
            })
            .catch(() => controller.abort());
    }, 30000);
    try {
        const snapshot = await indexUpload(row, assetReader(ASSET_DIR), controller.signal);
        controller.signal.throwIfAborted();
        const repo = repository(collections.workspace, objectStore(), row.projectId);
        const index = await repo.put(Buffer.from(JSON.stringify(snapshot)));
        return await dbCol.assets.finishMediaIndex(row.id, token, {
            index,
            version: snapshot.version
        });
    } catch (error) {
        await dbCol.assets.finishMediaIndex(row.id, token);
        console.warn('[MediaWorker] Media indexing will retry', row.id, error);
        return true;
    } finally {
        clearInterval(timer);
    }
}

let stopped = false,
    running = false,
    initialized = false;
export function wakeMediaIndexer() {
    if (running || stopped) return;
    running = true;
    void (async () => {
        if (!initialized) {
            await dbCol.assets.ensureMediaIndexQueue();
            initialized = true;
        }
        // Bound each backfill pass, even if old uploads are unavailable.
        for (let count = 0; !stopped && count < 20; count++) {
            if (!(await indexNextUpload())) break;
        }
    })()
        .catch((error) => console.warn('[MediaWorker] Index sweep will retry', error))
        .finally(() => {
            running = false;
        });
}

export async function stopMediaIndexer() {
    stopped = true;
    while (running) await new Promise((resolve) => setTimeout(resolve, 25));
}
