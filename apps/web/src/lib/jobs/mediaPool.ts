import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, link, unlink, lstat } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';

import { db } from '@repo/db';
import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId } from 'mongodb';

import { objectStore, assetKey } from '../assetStorage';
import { ASSET_DIR } from '../serverVariables';

// Storage identity survives replacement of a gateway. Two independent local
// directories must never share claims merely because they use the same MongoDB.
export async function storageIdentity(directory: string) {
    const file = join(directory, '.vizzy-pool');
    await mkdir(directory, { recursive: true });
    try {
        return await readIdentity(file);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    const candidate = randomUUID();
    const temp = file + '.' + candidate;
    await writeFile(temp, candidate, { flag: 'wx' });
    try {
        await link(temp, file);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    } finally {
        await unlink(temp);
    }
    return readIdentity(file);
}
async function readIdentity(file: string) {
    const id = (await readFile(file, 'utf8')).trim();
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid media pool identity');
    return 'media:' + id;
}
let identity: Promise<string> | undefined;
export const mediaPool = () =>
    (identity ??= (
        objectStore()
            ? Promise.resolve(
                  'media:' + createHash('sha256').update(objectStore()!.namespace).digest('hex')
              )
            : storageIdentity(ASSET_DIR)
    ).catch((e) => {
        identity = undefined;
        throw e;
    }));
export const videoInputs = join(ASSET_DIR, '.video-inputs');
export async function videoInput(filename: string) {
    await mkdir(videoInputs, { recursive: true });
    return join(videoInputs, filename);
}

// Existing hostname jobs can be adopted once the source is confirmed on this volume.
// Never adopt legacy absolute paths or video sources in machine-local temp folders.
export async function adoptJobs(pool: string) {
    const jobs = operationsCollections(db).jobs;
    const legacy = jobs.find(
        {
            status: 'queued',
            type: { $in: ['process_image_asset', 'recognize_image_text'] },
            nodeId: { $not: /^media:/ },
            'payload.sourcePath': { $exists: false }
        },
        { limit: 100 }
    );
    for await (const j of legacy) {
        let name = j.payload.sourceFilename;
        if (j.type === 'recognize_image_text') {
            if (!ObjectId.isValid(j.payload.assetId)) continue;
            name = (
                await projectLibraryCollections(db).assets.findOne({
                    _id: new ObjectId(j.payload.assetId)
                })
            )?.url;
        }
        if (
            typeof name !== 'string' ||
            !/^[-\w]+[.][\w]+$/.test(name) ||
            !(objectStore()
                ? (await objectStore()!.size(assetKey(name))) !== null
                : await lstat(join(ASSET_DIR, name))
                      .then((s) => s.isFile())
                      .catch(() => false))
        )
            continue;
        await jobs.updateOne(
            { _id: j._id, nodeId: j.nodeId, status: 'queued' },
            { $set: { nodeId: pool } }
        );
    }
}
export function startWorkerPresence(kind: 'media' | 'tiles', pool: string, slots = 1) {
    const key = randomUUID();
    const workers = operationsCollections(db).workers;
    const pulse = () =>
        void workers
            .updateOne(
                { _id: key },
                { $set: { kind, pool, slots, host: hostname(), seen: new Date() } },
                { upsert: true }
            )
            .catch(() => console.warn('[Worker] Presence update failed'));
    void workers
        .createIndex({ seen: 1 }, { expireAfterSeconds: 86400 })
        .catch(() => console.warn('[Worker] Cannot expire presence'));
    pulse();
    const timer = setInterval(pulse, 10000);
    timer.unref();
    return () => {
        clearInterval(timer);
        return workers.deleteOne({ _id: key }).catch(() => {});
    };
}
