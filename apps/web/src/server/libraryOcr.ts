import { projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId, type Db } from 'mongodb';

import type { imageScan } from '../lib/projectLibrary';
import type { z } from '../lib/zod';
import { imageFile, withImageReader } from './imageText';
import { assetStamp, projection, revisionGroups, type Actor } from './librarySearch';

// Resolve files from accessible current commits, never from a client-supplied path.
export async function scanImages(
    db: Db,
    actor: Actor,
    { ids, archived, after }: z.infer<typeof imageScan>,
    directory: string
) {
    const { commits, assets, imageText } = projectLibraryCollections(db);
    const linked = new Map<string, Set<string>>();
    for await (const refs of revisionGroups(db, actor, { archived }, ids)) {
        const join = await projection(db, refs);
        const rows = commits.aggregate([
            ...join,
            { $match: { $expr: { $eq: ['$index.stamp', '$stamp'] } } },
            { $project: { projectId: 1, 'index.slides.media': 1 } }
        ]);
        for await (const c of rows) {
            const project = String(c.projectId);
            if (refs.get(String(c._id))?.project !== project) continue;
            for (const slide of c.index.slides)
                for (const file of slide.media) {
                    if (!imageFile(file)) continue;
                    if (!linked.has(file)) linked.set(file, new Set());
                    linked.get(file)!.add(project);
                }
        }
    }
    const files = [...linked.keys()];
    const counts = { scanned: 0, cached: 0, failed: 0, withText: 0 };
    if (!files.length) return { ...counts, next: undefined };
    const batchSize = 3;
    const current = assets.find(
        {
            hidden: { $ne: true },
            deletedAt: null,
            ...(after ? { _id: { $gt: new ObjectId(after) } } : {}),
            $or: [{ url: { $in: files } }, { previewUrl: { $in: files } }]
        },
        { sort: { _id: 1 } }
    );
    const candidates: { id: ObjectId; stamp: string; source: string }[] = [];
    for await (const asset of current) {
        const allowed = [asset.url, asset.previewUrl].some(
            (file) =>
                linked.has(file) && (asset.public || linked.get(file)?.has(String(asset.projectId)))
        );
        if (!allowed) continue;
        const source = imageFile(asset.previewUrl) ? asset.previewUrl : asset.url;
        if (!imageFile(source)) continue;
        candidates.push({ id: asset._id, stamp: assetStamp(asset), source });
        if (candidates.length > batchSize) break;
    }
    const next = candidates.length > batchSize ? String(candidates[batchSize - 1]!.id) : undefined;
    await withImageReader(directory, async (read) => {
        for (const { id, stamp, source } of candidates.slice(0, batchSize)) {
            const previous = await imageText.findOne(
                { _id: id, stamp },
                { projection: { _id: 1 } }
            );
            if (previous) {
                counts.cached++;
                continue;
            }
            let text: string;
            try {
                text = await read(source);
            } catch {
                counts.failed++;
                continue;
            }
            await imageText.replaceOne(
                { _id: id },
                { stamp, text, indexedAt: new Date() },
                { upsert: true }
            );
            counts.scanned++;
            if (text) counts.withText++;
        }
    });
    return { ...counts, next };
}
