import { projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId, type Db } from 'mongodb';

import type { imageScan } from '../lib/projectLibrary';
import type { z } from '../lib/zod';
import { withImageReader, type ImageRead } from './imageText';
import { imageFile, ocrEligible, ocrReadable, type OcrAsset } from './imageTextPolicy';
import { imageTextStamp, projection, revisionGroups, type Actor } from './librarySearch';
import type { LibraryReader } from './libraryStorage';

type ReadImage = (asset: OcrAsset) => Promise<ImageRead>;
export type ImageTextOutcome = 'skipped' | 'cached' | 'indexed' | 'empty' | 'pending';

// Both the upload worker and staff backfill resolve the latest asset from Mongo.
// Store only a marker, with its reason, for an image too large to read.
async function indexImage(
    db: Db,
    id: ObjectId,
    read: ReadImage,
    expectedStamp?: string
): Promise<{ outcome: ImageTextOutcome; reason?: string }> {
    const { assets, imageText } = projectLibraryCollections(db);
    const asset = await assets.findOne({ _id: id });
    if (!asset || !ocrEligible(asset)) return { outcome: 'skipped' };
    const stamp = imageTextStamp(asset);
    if (expectedStamp && stamp !== expectedStamp) return { outcome: 'skipped' };
    const cached = await imageText.findOne(
        { _id: id, stamp },
        { projection: { skipped: 1, reason: 1 } }
    );
    if (cached)
        return cached.skipped
            ? { outcome: 'skipped', reason: cached.reason as string | undefined }
            : { outcome: 'cached' };
    const result = await read(asset);
    if ('pending' in result) return { outcome: 'pending' };

    // The stamp covers the original and its recorded variants. The file read must still
    // be one of this asset's own files.
    const current = await assets.findOne({ _id: id });
    if (
        !current ||
        !ocrEligible(current) ||
        imageTextStamp(current) !== stamp ||
        ('file' in result && !ocrReadable(current, result.file))
    )
        return { outcome: 'skipped' };
    await imageText.replaceOne(
        { _id: id },
        {
            stamp,
            ...('skip' in result
                ? { skipped: true, reason: result.skip }
                : {
                      source: result.file,
                      ...(result.text ? { text: result.text } : { empty: true })
                  }),
            indexedAt: new Date()
        },
        { upsert: true }
    );
    if ('skip' in result) return { outcome: 'skipped', reason: result.skip };
    return { outcome: result.text ? 'indexed' : 'empty' };
}

export function indexUploadedImage(db: Db, id: string, reader: LibraryReader) {
    return withImageReader(reader, (read) => indexImage(db, new ObjectId(id), read));
}

// Resolve files from accessible current commits, never from a client-supplied path.
export async function scanImages(
    db: Db,
    actor: Actor,
    { ids, archived, after }: z.infer<typeof imageScan>,
    reader: LibraryReader
) {
    const { commits, assets } = projectLibraryCollections(db);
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
    // An image whose variants are still being written counts as skipped here. Its upload job
    // reads it once they exist.
    const counts = { scanned: 0, cached: 0, failed: 0, withText: 0, skipped: 0 };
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
    const candidates: { id: ObjectId; stamp: string }[] = [];
    for await (const asset of current) {
        const allowed = [asset.url, asset.previewUrl].some(
            (file) =>
                linked.has(file) && (asset.public || linked.get(file)?.has(String(asset.projectId)))
        );
        if (!allowed) continue;
        candidates.push({ id: asset._id, stamp: imageTextStamp(asset) });
        if (candidates.length > batchSize) break;
    }
    const next = candidates.length > batchSize ? String(candidates[batchSize - 1]!.id) : undefined;
    await withImageReader(reader, async (read) => {
        for (const { id, stamp } of candidates.slice(0, batchSize)) {
            try {
                const { outcome } = await indexImage(db, id, read, stamp);
                if (outcome === 'pending') counts.skipped++;
                else if (outcome === 'cached' || outcome === 'skipped') counts[outcome]++;
                else {
                    counts.scanned++;
                    if (outcome === 'indexed') counts.withText++;
                }
            } catch {
                counts.failed++;
            }
        }
    });
    return { ...counts, next };
}
