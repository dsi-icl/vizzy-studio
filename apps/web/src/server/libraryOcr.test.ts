import { test, expect } from 'bun:test';
import { mkdtemp, rm, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { projectLibraryCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import sharp from 'sharp';

import { generateVariants } from '../lib/serverAssetUtils';
import { withImageReader } from './imageText';
import {
    imageFile,
    ocrEligible,
    ocrFiles,
    ocrLimits,
    ocrReadable,
    ocrSource,
    tooLargeReason,
    type OcrMeasure
} from './imageTextPolicy';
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
    const normal = { url: 'slide.png', size: ocrLimits.bytes + 1, mimeType: 'image/png' };
    expect(ocrEligible(normal)).toBe(true);
    for (const excluded of [
        { hidden: true },
        { deletedAt: new Date() },
        { deepZoomJobId: 'pending' },
        { deepZoom: { status: 'ready' }, previewUrl: 'slide.png' },
        { mimeType: 'video/mp4' }
    ]) {
        expect(ocrEligible({ ...normal, ...excluded })).toBe(false);
    }
});

// Measurements by file name. A name that is absent is a missing file.
function measured(table: Record<string, OcrMeasure>) {
    const opened: string[] = [];
    const measure = async (file: string) => {
        opened.push(file);
        return table[file] ?? null;
    };
    return { measure, opened };
}
const photo = { url: 'photo.png', sizes: [50, 200, 800, 1600, 2400, 3200, 4032] };
const fits = { bytes: 1000, width: 100, height: 100, format: 'png' };
const variant = { bytes: 1000, width: 3200, height: 2400, format: 'webp' };

test('OCR reads the original when it fits and the largest fitting variant otherwise', async () => {
    const { measure, opened } = measured({
        'photo.png': { ...fits, width: 4032, height: 3024 },
        'photo_4032.webp': { ...variant, width: 4032, height: 3024 },
        'photo_3200.webp': variant,
        'photo_2400.webp': { ...variant, width: 2400, height: 1800 }
    });
    expect(await ocrSource(photo, measure)).toEqual({ file: 'photo_3200.webp' });
    // Smaller variants are never opened once a larger one fits.
    expect(opened).toEqual(['photo.png', 'photo_4032.webp', 'photo_3200.webp']);
    expect(
        await ocrSource(photo, measured({ 'photo.png': fits, 'photo_3200.webp': variant }).measure)
    ).toEqual({ file: 'photo.png' });
    // A recorded variant that is missing from storage is passed over.
    expect(
        await ocrSource(
            photo,
            measured({ 'photo.png': { bytes: ocrLimits.bytes + 1 }, 'photo_2400.webp': variant })
                .measure
        )
    ).toEqual({ file: 'photo_2400.webp' });
});

// Each limit at limit-1, limit and limit+1. The largest product of two sides within the edge
// limit below the pixel limit is 2414 x 4971; no pair of sides gives exactly limit-1.
test.each([
    [
        'bytes',
        { bytes: ocrLimits.bytes - 1 },
        { bytes: ocrLimits.bytes },
        { bytes: ocrLimits.bytes + 1 }
    ],
    [
        'edge',
        { width: ocrLimits.edge - 1, height: 10 },
        { width: ocrLimits.edge, height: 10 },
        { width: ocrLimits.edge + 1, height: 10 }
    ],
    [
        'pixels',
        { width: 2414, height: 4971 },
        { width: 2400, height: 5000 },
        { width: 2557, height: 4693 }
    ]
] as const)(
    'OCR applies the %s limit to the original and to each variant',
    async (_, below, at, above) => {
        expect(2414 * 4971).toBeLessThan(ocrLimits.pixels);
        expect(2400 * 5000).toBe(ocrLimits.pixels);
        expect(2557 * 4693).toBe(ocrLimits.pixels + 1);
        const pick = (original: Partial<OcrMeasure>, small: Partial<OcrMeasure> = fits) =>
            ocrSource(
                photo,
                measured({
                    'photo.png': { ...fits, ...original },
                    'photo_4032.webp': { ...fits, format: 'webp', ...original },
                    'photo_200.webp': { ...fits, format: 'webp', ...small }
                }).measure
            );
        expect(await pick(below)).toEqual({ file: 'photo.png' });
        expect(await pick(at)).toEqual({ file: 'photo.png' });
        expect(await pick(above)).toEqual({ file: 'photo_200.webp' });
        expect(await pick(above, above)).toEqual({ skip: tooLargeReason });
    }
);

test('OCR skips an image with no fitting size and waits for variants still being written', async () => {
    const strip = { url: 'strip.png', sizes: [40] };
    const tall = { bytes: 1000, width: 40, height: 6000, format: 'png' };
    const table = { 'strip.png': tall, 'strip_40.webp': { ...tall, format: 'webp' } };
    expect(await ocrSource(strip, measured(table).measure)).toEqual({ skip: tooLargeReason });
    const large = { 'photo.png': { bytes: ocrLimits.bytes + 1 } };
    expect(
        await ocrSource({ url: 'photo.png', mediaProcessing: true }, measured(large).measure)
    ).toEqual({ pending: true });
    // An original that fits is read at once, even before its variants exist.
    expect(
        await ocrSource(
            { url: 'photo.png', mediaProcessing: true },
            measured({ 'photo.png': fits }).measure
        )
    ).toEqual({ file: 'photo.png' });
});

test('OCR reads only the original and its own recorded variants', () => {
    const asset = { url: 'abc.jpg', sizes: [800, 3200] };
    expect(ocrFiles(asset)).toEqual(['abc.jpg', 'abc_3200.webp', 'abc_800.webp']);
    expect(ocrReadable(asset, 'abc_3200.webp')).toBe(true);
    for (const file of [
        'abc_1600.webp',
        'other_3200.webp',
        'abc.png',
        '../abc_3200.webp',
        'abc_3200.webp/../secret.png',
        undefined
    ])
        expect(ocrReadable(asset, file)).toBe(false);
    expect(ocrFiles({ ...asset, sizes: [3200, -1, 1.5, '800', 3200] })).toEqual([
        'abc.jpg',
        'abc_3200.webp'
    ]);
    expect(ocrFiles({ ...asset, hidden: true })).toEqual([]);
});

test('bounded streams reject short and oversized bodies before OCR', async () => {
    for (const size of [1, 3]) {
        const reader = { size: async () => size, stream: async () => new Blob(['xx']).stream() };
        const failure = await withImageReader(reader, (read) => read({ url: 'asset.png' })).catch(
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
            const processImage = async () =>
                (await indexUploadedImage(db, String(insertedId), remote)).outcome;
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

// A project whose only slide shows one image, for the search half of these tests.
async function placed(db: Db, url: string, actor: { email: string }) {
    const { projects, commits } = projectLibraryCollections(db);
    const projectId = new ObjectId(),
        head = new ObjectId();
    await projects.insertOne({
        _id: projectId,
        name: 'Photos',
        createdAt: 1,
        updatedAt: 1,
        collaborators: [{ role: 'viewer', email: actor.email }],
        stages: [{ id: 'main', headCommitId: head }]
    });
    await commits.insertOne({
        _id: head,
        projectId,
        content: {
            slides: [{ id: 'slide-1', name: 'Photo', layers: [{ type: 'image', url }] }]
        }
    });
    return projectId;
}
test.skipIf(!uri)(
    'a photo over the OCR limits is read from its largest fitting variant and found',
    async () => {
        const dir = await mkdtemp(join(tmpdir(), 'library-variants-'));
        const client = new MongoClient(uri!);
        const db = client.db('ocr_test_' + new ObjectId().toHexString());
        const { assets, imageText } = projectLibraryCollections(db);
        const actor = { role: 'operator', email: 'member@example.org' };
        try {
            // A 12 MP phone photo: 4032 x 3024 is over the 12,000,000 pixel limit.
            const path = join(dir, 'photo.png');
            await sharp(
                Buffer.from(
                    '<svg width="4032" height="3024" xmlns="http://www.w3.org/2000/svg"><rect width="4032" height="3024" fill="#fff"/><text font-family="sans-serif" font-size="260" x="200" y="1600" fill="#000">Harbour Lighthouse</text></svg>'
                )
            )
                .png()
                .toFile(path);
            // The media worker's own variants, as an upload stores them.
            const sizes = await generateVariants(path, 'photo', dir);
            expect(sizes).toEqual([50, 200, 800, 1600, 2400, 3200, 4032]);
            const { insertedId } = await assets.insertOne({
                projectId: await placed(db, 'photo.png', actor),
                name: 'Photo',
                url: 'photo.png',
                sizes,
                updatedAt: 1
            });
            const before = await Bun.file(path).arrayBuffer();
            expect(await indexUploadedImage(db, String(insertedId), libraryReader(dir))).toEqual({
                outcome: 'indexed'
            });
            const row = await imageText.findOne({ _id: insertedId });
            expect(row?.source).toBe('photo_3200.webp');
            expect(row?.text).toContain('Lighthouse');
            // No new image is created and the original is untouched.
            expect(
                Buffer.from(await Bun.file(path).arrayBuffer()).equals(Buffer.from(before))
            ).toBe(true);
            expect(await matchingIds(db, { scope: 'images', q: 'Lighthouse' }, actor)).toHaveLength(
                1
            );
            // A change to the recorded variants invalidates the result.
            await assets.updateOne({ _id: insertedId }, { $set: { sizes: [50, 200] } });
            expect(await matchingIds(db, { scope: 'images', q: 'Lighthouse' }, actor)).toEqual([]);
        } finally {
            await db.dropDatabase();
            await client.close();
            await rm(dir, { recursive: true });
        }
    },
    90000
);

test.skipIf(!uri)(
    'automatic OCR skips an image with no fitting size, waits for variants and remembers blanks',
    async () => {
        const dir = await mkdtemp(join(tmpdir(), 'library-limits-'));
        const client = new MongoClient(uri!);
        const db = client.db('ocr_test_' + new ObjectId().toHexString());
        const { assets, imageText } = projectLibraryCollections(db);
        const reader = libraryReader(dir);
        try {
            const image = async (url: string, width: number, height: number) => {
                await sharp({ create: { width, height, channels: 3, background: 'white' } })
                    .png()
                    .toFile(join(dir, url));
                return url;
            };
            // Too tall to read and too narrow for any smaller variant.
            const strip = await image('strip.png', 40, 6000);
            const sizes = await generateVariants(join(dir, strip), 'strip', dir);
            expect(sizes).toEqual([40]);
            const tall = await assets.insertOne({ url: strip, sizes });
            const run = (id: ObjectId) => indexUploadedImage(db, String(id), reader);
            expect(await run(tall.insertedId)).toEqual({
                outcome: 'skipped',
                reason: tooLargeReason
            });
            expect(await imageText.findOne({ _id: tall.insertedId })).toMatchObject({
                skipped: true,
                reason: tooLargeReason
            });
            expect(await run(tall.insertedId)).toEqual({
                outcome: 'skipped',
                reason: tooLargeReason
            });

            // Variants still being written: no marker, so the job runs again later.
            const waiting = await assets.insertOne({
                url: await image('waiting.png', 4032, 3024),
                mediaProcessing: true
            });
            expect(await run(waiting.insertedId)).toEqual({ outcome: 'pending' });
            expect(await imageText.findOne({ _id: waiting.insertedId })).toBeNull();

            // The byte limit is checked before the file is opened.
            const heavy = await image('heavy.png', 64, 64);
            await truncate(join(dir, heavy), ocrLimits.bytes + 1);
            const big = await assets.insertOne({ url: heavy });
            expect(await run(big.insertedId)).toEqual({
                outcome: 'skipped',
                reason: tooLargeReason
            });

            const blank = await assets.insertOne({ url: await image('blank.png', 200, 200) });
            expect(await run(blank.insertedId)).toEqual({ outcome: 'empty' });
            expect(await run(blank.insertedId)).toEqual({ outcome: 'cached' });
            expect((await imageText.findOne({ _id: blank.insertedId }))?.text).toBeUndefined();
        } finally {
            await db.dropDatabase();
            await client.close();
            await rm(dir, { recursive: true });
        }
    },
    90000
);
