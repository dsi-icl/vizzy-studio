import { test, expect } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { projectLibraryCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId } from 'mongodb';
import sharp from 'sharp';

import { imageFile } from './imageText';
import { scanImages } from './libraryOcr';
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
const uri = process.env.LIBRARY_TEST_MONGO;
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
        const scan = (who = actor) => scanImages(db, who, { ids: [id], archived: false }, dir);
        const filters = { scope: 'images' as const, q: 'Expedition' };
        try {
            await sharp(
                Buffer.from(
                    '<svg width="960" height="200" xmlns="http://www.w3.org/2000/svg"><rect width="960" height="200" fill="#fff"/><text font-family="sans-serif" font-size="76" x="50" y="124" fill="#000">Ocean Expedition</text></svg>'
                )
            )
                .png()
                .toFile(join(dir, 'fixture.png'));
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
            await assets.insertOne({ projectId, name: 'Poster', url: 'fixture.png', updatedAt: 1 });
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
