import { test, expect } from 'bun:test';

import { MongoClient } from 'mongodb';

import { WallsCollection } from './walls.collection';

const uri = process.env.VIZZY_TEST_MONGO;
test.skipIf(!uri)(
    'a stale legacy read preserves the newer live binding and keeps its owner private',
    async () => {
        const client = await MongoClient.connect(uri!);
        const db = client.db('binding_test_' + crypto.randomUUID().replaceAll('-', ''));
        try {
            class TestWalls extends WallsCollection {
                readStale(doc: Record<string, unknown>) {
                    return this.fromDB(doc);
                }
            }
            const walls = new TestWalls(db);
            const raw = db.collection('walls');
            const wallId = 'dual';
            await raw.insertOne({
                wallId,
                name: 'Dual',
                boundProjectId: 'old',
                bindingRevision: 1,
                createdAt: new Date(0)
            });
            const stale = await raw.findOne({ wallId });
            const owner = 'editor@example.test';
            expect(
                await walls.changeBinding(wallId, 1, {
                    projectId: 'new',
                    commitId: 'head',
                    slideId: 'two',
                    source: 'live',
                    launchId: 'launch',
                    boundByEmail: owner
                })
            ).toBe(true);
            walls.readStale(stale!);
            for (let i = 0; i < 100 && !(await raw.findOne({ wallId, _version: 2 })); i++)
                await Bun.sleep(10);
            expect(await raw.findOne({ wallId })).toMatchObject({
                _version: 2,
                bindingRevision: 2,
                boundProjectId: 'new',
                boundSlideId: 'two',
                createdAt: 0
            });
            expect(await walls.ownsLiveBinding(wallId, 2, owner)).toBe(true);
            expect(await walls.ownsLiveBinding(wallId, 1, owner)).toBe(false);
            expect(await walls.ownsLiveBinding(wallId, 2, 'other@example.test')).toBe(false);
            expect(await walls.findOne({ wallId })).not.toHaveProperty('boundByEmail');
            // A stop names who presents the live binding it ends (decision 102), and only that one.
            expect(await walls.liveOwner(wallId, 2)).toBe(owner);
            expect(await walls.liveOwner(wallId, 1)).toBeNull();
            await raw.insertMany(
                ['gallery', 'signage', 'preview'].map((kind) => ({
                    wallId: kind,
                    boundSource: kind === 'preview' ? 'live' : kind,
                    programPreview: kind === 'preview' ? {} : null,
                    boundCommitId: 'head',
                    boundSlideId: 'two',
                    bindingRevision: 1
                }))
            );
            expect(await walls.refreshLivePrograms('other', ['two'])).toEqual([]);
            expect(await walls.refreshLivePrograms('head', ['one'])).toEqual([]);
            expect(await walls.refreshLivePrograms('head', ['two'])).toEqual([wallId]);
            expect(await walls.ownsLiveBinding(wallId, 3, owner)).toBe(true);
            expect(await raw.findOne({ wallId })).toMatchObject({
                launchId: 'launch',
                bindingRevision: 3
            });
            expect(await walls.changeBinding(wallId, 3, null)).toBe(true);
            expect(await walls.ownsLiveBinding(wallId, 4, owner)).toBe(false);
            expect(await walls.liveOwner(wallId, 4)).toBeNull();
            expect(await walls.liveOwner('gallery', 1)).toBeNull();
        } finally {
            await db.dropDatabase();
            await client.close();
        }
    }
);
