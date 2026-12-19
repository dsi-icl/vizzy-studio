import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { operationsCollections, projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId, type Db, type ChangeStream, type Document } from 'mongodb';

import { ocrEligible } from './imageTextPolicy';
import { assetStamp, imageTextStamp, projection, revisionGroups } from './librarySearch';
import { consumeOriginal, inspectOriginal, localName, type LibraryReader } from './libraryStorage';

const system = { role: 'admin', email: '' };

export const inspections = 'libraryAssetChecks';
export const checks = 'libraryProjectChecks';
export const maintenance = (db: Db) => operationsCollections(db).maintenance;

export async function inspectProjects(db: Db, ids: string[]) {
    const audit = operationsCollections(db).checks;
    const results = new Map(
        ids.map((id) => [id, { missing: new Set<string>(), fingerprints: new Set<string>() }])
    );
    for (const archived of [false, true]) {
        for await (const refs of revisionGroups(db, system, { archived }, ids)) {
            const pipeline = await projection(db, refs);
            const indexed = projectLibraryCollections(db).commits.aggregate([
                ...pipeline,
                { $match: { $expr: { $eq: ['$index.stamp', '$stamp'] } } },
                { $project: { projectId: 1, slides: '$index.slides' } }
            ]);
            const media = new Map<string, Set<string>>();
            const found = new Set<string>();
            for await (const row of indexed) {
                const ref = refs.get(String(row._id));
                if (!ref || ref.project !== String(row.projectId)) continue;
                found.add(String(row._id));
                const item = results.get(ref.project)!;
                const content: string[] = [];
                for (const slide of row.slides) {
                    content.push(slide.text);
                    for (const file of slide.media) {
                        if (!localName(file)) continue;
                        if (!media.has(file)) media.set(file, new Set());
                        media.get(file)!.add(ref.project);
                    }
                }
                const text = content.join('\n').trim();
                if (text.length >= 24)
                    item.fingerprints.add(createHash('sha256').update(text).digest('hex'));
            }
            for (const [id, ref] of refs)
                if (!found.has(id)) results.get(ref.project)!.missing.add('revision:' + id);
            if (media.size) {
                const keys = [...media.keys()];
                for await (const a of projectLibraryCollections(db).assets.find(
                    {
                        hidden: { $ne: true },
                        deletedAt: null,
                        $or: [{ url: { $in: keys } }, { previewUrl: { $in: keys } }]
                    },
                    { projection: { url: 1, previewUrl: 1, projectId: 1, public: 1 } }
                )) {
                    for (const name of [a.url, a.previewUrl]) {
                        if (a.public) media.delete(name);
                        else media.get(name)?.delete(String(a.projectId));
                    }
                }
                for (const [file, owners] of media)
                    for (const id of owners) results.get(id)!.missing.add(file);
            }
        }
    }
    if (ids.length)
        await audit.bulkWrite(
            [...results].map(([id, r]) => ({
                updateOne: {
                    filter: { _id: new ObjectId(id) },
                    update: {
                        $set: {
                            missing: r.missing.size,
                            missingExamples: [...r.missing].slice(0, 10),
                            fingerprints: [...r.fingerprints],
                            checked: new Date()
                        }
                    },
                    upsert: true
                }
            }))
        );
}

// Hash ordinary files once, streaming from disk. Never read giant originals for deduplication.
async function fingerprint(reader: LibraryReader, name: string, size: number) {
    const hash = createHash('sha256');
    await consumeOriginal(reader, name, size, (chunk) => hash.update(chunk));
    return hash.digest('hex');
}
export async function inspectAssets(
    db: Db,
    pool: string,
    reader: LibraryReader,
    active: () => boolean = () => true
) {
    const stats = { assets: 0, eligible: 0, read: 0, empty: 0, skipped: 0, pending: 0 };
    const jobs = operationsCollections(db).jobs;
    const records = operationsCollections(db).inspections;
    const assets = projectLibraryCollections(db).assets.aggregate(
        [
            { $match: { deletedAt: null, hidden: { $ne: true } } },
            {
                $lookup: {
                    from: inspections,
                    localField: '_id',
                    foreignField: '_id',
                    as: 'check'
                }
            },
            {
                $lookup: {
                    from: 'projectImageText',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'ocr'
                }
            },
            { $project: { 'ocr.text': 0 } }
        ],
        { batchSize: 100 }
    );
    for await (const a of assets) {
        if (!active()) break;
        const stamp = assetStamp(a);
        const old = a.check[0];
        const name = a.url;
        if (!localName(name)) continue;
        const info = await inspectOriginal(reader, name);
        const missing = info === null;
        let hash: string | undefined;
        if (info && !missing && !a.deepZoom && !a.deepZoomJobId && info.size <= 64 * 1024 * 1024) {
            hash = old?.stamp === stamp && old?.modified === info.version ? old.hash : undefined;
            if (!hash) hash = await fingerprint(reader, name, info.size);
        }
        if (
            !old ||
            old.stamp !== stamp ||
            old.missing !== missing ||
            old.modified !== info?.version ||
            old.hash !== hash
        )
            await records.replaceOne(
                { _id: a._id },
                { stamp, missing, hash, modified: info?.version },
                { upsert: true, ignoreUndefined: true }
            );
        stats.assets++;
        if (!missing && ocrEligible(a)) {
            const indexed = a.ocr[0];
            const textStamp = imageTextStamp(a);
            if (indexed?.stamp === textStamp && indexed.skipped) {
                stats.skipped++;
                continue;
            }
            stats.eligible++;
            if (indexed?.stamp === textStamp) {
                stats.read++;
                if (indexed.empty) stats.empty++;
            } else {
                stats.pending++;
                const assetId = String(a._id);
                const now = new Date();
                // A failed attempt stays visible for explicit retry. An upload job may
                // have been queued between the cursor snapshot and this check.
                await jobs.updateOne(
                    {
                        type: 'recognize_image_text',
                        'payload.assetId': assetId,
                        $or: [
                            { sourceVersion: textStamp },
                            { status: { $in: ['queued', 'running'] } }
                        ]
                    },
                    {
                        $setOnInsert: {
                            type: 'recognize_image_text',
                            nodeId: pool,
                            payload: { assetId },
                            sourceVersion: textStamp,
                            status: 'queued',
                            attempts: 0,
                            maxAttempts: 3,
                            createdAt: now,
                            updatedAt: now,
                            runAfter: now
                        }
                    },
                    { upsert: true }
                );
            }
        }
        if (stats.assets % 100 === 0) {
            await maintenance(db).updateOne({ _id: pool }, { $set: stats });
            await sleep(20);
        }
    }
    return stats;
}

export async function claimMaintenance(db: Db, pool: string, owner: string) {
    const state = maintenance(db);
    try {
        return await state.findOneAndUpdate(
            {
                _id: pool,
                $or: [{ owner }, { until: { $lt: new Date() } }, { until: { $exists: false } }]
            },
            { $set: { owner, until: new Date(Date.now() + 45000) } },
            { upsert: true, returnDocument: 'after' }
        );
    } catch (e) {
        if ((e as { code?: number }).code === 11000) return null;
        throw e;
    }
}

// Only one observer per storage pool. A periodic sweep repairs missed changes
// after restarts, elections and change stream errors.
export function startLibraryMaintenance(db: Db, pool: string, reader: LibraryReader) {
    const owner = randomUUID();
    const state = maintenance(db);
    let validUntil = 0,
        busy = false,
        electing = false,
        due = 0;
    let stream: ChangeStream | undefined;
    let assetsDue = Infinity;
    let assetsDirty = false;
    const pending = new Set<string>();
    let stopped = false;
    const active = () => !stopped && validUntil > Date.now();
    function watch() {
        if (stream) return;
        const next = db.watch(
            [
                {
                    $match: {
                        'ns.coll': { $in: ['projects', 'commits', 'assets', 'projectImageText'] }
                    }
                }
            ],
            {
                fullDocument: 'updateLookup'
            }
        );
        stream = next;
        next.on('change', (change) => {
            if (!('documentKey' in change)) return;
            if (change.ns.coll === 'assets' || change.ns.coll === 'projectImageText') {
                if (!assetsDirty) assetsDue = Date.now() + 30000;
                assetsDirty = true;
                return;
            }
            const doc: Document | undefined =
                'fullDocument' in change ? change.fullDocument : undefined;
            const id = change.ns.coll === 'projects' ? change.documentKey._id : doc?.projectId;
            if (id && ObjectId.isValid(id)) pending.add(String(id));
        });
        next.on('error', () => {
            stream = undefined;
            void next.close().catch(() => {});
        });
    }
    async function tick() {
        if (electing) return;
        electing = true;
        try {
            const record = await claimMaintenance(db, pool, owner);
            if (!record || stopped) {
                validUntil = 0;
                await stream?.close();
                stream = undefined;
                return;
            }
            validUntil = Number(record.until);
            watch();
            if (!busy && record.requested) due = 0;
        } catch {
            console.warn('[Library] Waiting for maintenance lease');
        } finally {
            electing = false;
        }
    }
    async function work() {
        if (!active() || busy) return;
        busy = true;
        try {
            if (pending.size) {
                const ids = [...pending].slice(0, 100);
                for (const id of ids) pending.delete(id);
                await inspectProjects(db, ids);
            }
            if (due > Date.now() && assetsDue > Date.now()) return;
            const key = { _id: pool, owner };
            if (due <= Date.now()) {
                due = Date.now() + 600000;
                const projects = projectLibraryCollections(db).projects;
                const total = await projects.countDocuments();
                let done = 0;
                await state.updateOne(key, { $set: { done, total }, $unset: { requested: '' } });
                const batch: string[] = [];
                for await (const p of projects.find({}, { projection: { _id: 1 } })) {
                    if (!active()) return;
                    batch.push(String(p._id));
                    if (batch.length < 100) continue;
                    await inspectProjects(db, batch.splice(0));
                    done += 100;
                    await state.updateOne(key, { $set: { done } });
                    await sleep(25);
                }
                if (batch.length) await inspectProjects(db, batch);
                await state.updateOne(key, { $set: { done: total } });
            }
            assetsDirty = false;
            assetsDue = Infinity;
            const stats = await inspectAssets(db, pool, reader, active);
            if (active())
                await state.updateOne(key, {
                    $set: { ...stats, checked: new Date() },
                    $unset: { lastError: '' }
                });
        } catch (e) {
            due = Date.now() + 30000;
            assetsDirty = false;
            assetsDue = Infinity;
            console.warn(
                '[Library] Index maintenance will retry',
                e instanceof Error ? e.name : ''
            );
            await state
                .updateOne({ _id: pool, owner }, { $set: { lastError: new Date() } })
                .catch(() => {});
        } finally {
            busy = false;
        }
    }
    void tick().then(work);
    const election = setInterval(tick, 10000).unref();
    const scan = setInterval(work, 2000).unref();
    return async () => {
        stopped = true;
        clearInterval(election);
        clearInterval(scan);
        while (electing || busy) await new Promise((resolve) => setTimeout(resolve, 25));
        await stream?.close();
    };
}
