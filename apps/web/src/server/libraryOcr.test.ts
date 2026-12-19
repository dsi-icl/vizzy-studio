import { test, expect } from 'bun:test';
import { mkdtemp, rm, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { projectLibraryCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId } from 'mongodb';
import sharp from 'sharp';

import { withImageReader } from './imageText';
import { imageFile, ocrLimits, ocrSource, reasonableRaster } from './imageTextPolicy';
import { indexUploadedImage, scanImages } from './libraryOcr';
import { libraryReader } from './libraryStorage';
import { matchingIds, staffPage } from './projectLibrary';

test('image reads only accept a local raster filename', () => {
    expect(imageFile('a-b_3.webp')).toBe(true);
    for (const name of [
        '../secret.jpg',
        'https://host/image.png',
        'a.svg',
        'data:image/png,abc',
        'image.png?x'
    ])
        expect(imageFile(name)).toBe(false);
});
test('OCR eligibility is independent of upload and tile thresholds', () => {
    const normal = { url: 'slide.png', size: ocrLimits.bytes, mimeType: 'image/png' };
    expect(ocrSource(normal)).toBe(normal.url);
    for (const excluded of [
        { size: normal.size + 1 },
        { hidden: true },
        { deletedAt: new Date() },
        { deepZoomJobId: 'pending' },
        { deepZoom: { status: 'ready' }, previewUrl: 'slide.png' },
        { mimeType: 'video/mp4' }
    ]) {
        expect(ocrSource({ ...normal, ...excluded })).toBeNull();
    }
    const image = { format: 'png', width: 4000, height: 3000 };
    expect(reasonableRaster(image)).toBe(true);
    expect(reasonableRaster({ ...image, height: 3001 })).toBe(false);
    expect(reasonableRaster({ ...image, width: 5121, height: 10 })).toBe(false);
    expect(reasonableRaster({ ...image, pages: 2 })).toBe(false);
    expect(reasonableRaster({ ...image, format: 'svg' })).toBe(false);
});

test('bounded streams reject short and oversized bodies before OCR', async () => {
    for (const size of [1, 3]) {
        const reader = { size: async () => size, stream: async () => new Blob(['xx']).stream() };
        const failure = await withImageReader(reader, (read) => read('asset.png')).catch(
            (error: unknown) => error
        );
        expect(failure).toBeInstanceOf(Error);
        expect((failure as Error).message).toContain(size === 1 ? 'exceeded' : 'Incomplete');
    }
});
const uri = process.env.LIBRARY_TEST_MONGO;
// CI provides a replica set. A missing URI there must fail instead of skipping.
if (process.env.CI && !uri) throw Error('Set LIBRARY_TEST_MONGO to a disposable replica set');
test.skipIf(!uri)(
    'embedded OCR finds pixels, honours access, and invalidates changed assets',
    async () => {
        const dir = await mkdtemp(join(tmpdir(), 'library-images-'));
        const client = new MongoClient(uri!);
        const db = client.db('ocr_test_' + new ObjectId().toHexString());
        const { assets, commits, projects, imageText } = projectLibraryCollections(db);
        const actor = { role: 'operator', email: 'member@example.org' };
        const other = { role: 'operator', email: 'other@example.org' };
        const projectId = new ObjectId(),
            head = new ObjectId(),
            id = String(projectId);
        const scan = (who = actor) =>
            scanImages(db, who, { ids: [id], archived: false }, libraryReader(dir));
        const filters = { scope: 'images' as const, q: 'Expedition' };
        try {
            await sharp(
                Buffer.from(
                    '<svg width="960" height="200" xmlns="http://www.w3.org/2000/svg"><rect width="960" height="200" fill="#fff"/><text font-family="sans-serif" font-size="76" x="50" y="124" fill="#000">Ocean Expedition</text></svg>'
                )
            )
                .png()
                .toFile(join(dir, 'fixture.png'));
            const original = Bun.file(join(dir, 'fixture.png'));
            const remote = {
                size: async () => original.size,
                stream: async () => original.stream()
            };
            const { insertedId } = await assets.insertOne({
                projectId,
                name: 'Poster',
                url: 'fixture.png',
                updatedAt: 1
            });
            const processImage = () => indexUploadedImage(db, String(insertedId), remote);
            expect(await processImage()).toBe('indexed');
            expect(await processImage()).toBe('cached');
            expect(await matchingIds(db, filters, actor)).toEqual([]);
            await projects.insertOne({
                _id: projectId,
                name: 'Demo',
                createdAt: 1,
                updatedAt: 1,
                collaborators: [{ role: 'viewer', email: actor.email }],
                stages: [{ id: 'main', headCommitId: head }]
            });
            await commits.insertOne({
                _id: head,
                projectId,
                content: {
                    slides: [
                        {
                            id: 'slide-1',
                            name: 'Poster',
                            layers: [
                                {
                                    type: 'image',
                                    url: 'https://studio.invalid/api/assets/fixture.png?size=2'
                                }
                            ]
                        }
                    ]
                }
            });
            expect(await matchingIds(db, filters, actor)).toEqual([id]);
            expect((await scan()).cached).toBe(1);
            await assets.updateOne(
                { _id: insertedId },
                { $set: { deepZoom: { status: 'ready' }, previewUrl: 'fixture.png' } }
            );
            expect(await processImage()).toBe('skipped');
            expect(await scan()).toMatchObject({ skipped: 1, scanned: 0, failed: 0 });
            expect(await matchingIds(db, filters, actor)).toEqual([]);
            await assets.updateOne(
                { _id: insertedId },
                { $unset: { deepZoom: '', previewUrl: '' } }
            );
            await imageText.deleteOne({ _id: insertedId });
            expect((await scan(other)).scanned).toBe(0);
            expect(await imageText.countDocuments()).toBe(0);
            expect(await scan()).toMatchObject({ scanned: 1, withText: 1, failed: 0 });
            expect((await scan()).cached).toBe(1);
            expect(await matchingIds(db, filters, actor)).toEqual([id]);
            expect(await matchingIds(db, { q: filters.q }, actor)).toEqual([id]);
            expect(await matchingIds(db, { scope: 'images', q: 'Poster' }, actor)).toEqual([]);
            expect(
                (await staffPage(db, { filters, limit: 1 }, actor)).items[0]?.hits?.[0]
            ).toMatchObject({ slideId: 'slide-1', imageText: true, editable: false });
            expect(await matchingIds(db, filters, other)).toEqual([]);
            await assets.updateOne({ projectId }, { $set: { hidden: true } });
            expect(await matchingIds(db, filters, actor)).toEqual([]);
            await assets.updateOne({ projectId }, { $set: { hidden: false, updatedAt: 2 } });
            expect(await matchingIds(db, filters, actor)).toEqual([]);
            await assets.updateOne({ projectId }, { $set: { updatedAt: 1 } });
            await projects.updateOne({ _id: projectId }, { $set: { collaborators: [] } });
            expect(await matchingIds(db, filters, actor)).toEqual([]);
        } finally {
            await db.dropDatabase();
            await client.close();
            await rm(dir, { recursive: true });
        }
    },
    90000
);

test.skipIf(!uri)(
    'automatic OCR skips oversized originals and remembers a blank result',
    async () => {
        const dir = await mkdtemp(join(tmpdir(), 'library-limits-'));
        const client = new MongoClient(uri!);
        const db = client.db('ocr_test_' + new ObjectId().toHexString());
        const { assets, imageText } = projectLibraryCollections(db);
        try {
            for (const [width, height] of [
                [5121, 20],
                [4000, 3001],
                [64, 64],
                [200, 200]
            ] as const) {
                const url = width + '.png';
                const path = join(dir, url);
                await sharp({ create: { width, height, channels: 3, background: 'white' } })
                    .png()
                    .toFile(path);
                if (width === 64) await truncate(path, ocrLimits.bytes + 1);
                const { insertedId } = await assets.insertOne({ url });
                const run = () => indexUploadedImage(db, String(insertedId), libraryReader(dir));
                if (width === 200) {
                    expect(await run()).toBe('empty');
                    expect(await run()).toBe('cached');
                    expect((await imageText.findOne({ _id: insertedId }))?.text).toBeUndefined();
                } else {
                    expect(await run()).toBe('skipped');
                    expect((await imageText.findOne({ _id: insertedId }))?.skipped).toBe(true);
                }
            }
        } finally {
            await db.dropDatabase();
            await client.close();
            await rm(dir, { recursive: true });
        }
    },
    90000
);
