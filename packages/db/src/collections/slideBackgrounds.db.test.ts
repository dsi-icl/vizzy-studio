import { expect, test } from 'bun:test';

import { MongoClient, ObjectId } from 'mongodb';

import { moveStoredBackgrounds } from './slideBackgrounds';

const uri = process.env.VIZZY_TEST_MONGO;

const style = {
    numericId: 1,
    type: 'background',
    config: {
        cx: 0,
        cy: 0,
        width: 1,
        height: 1,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 0,
        visible: true
    },
    backgroundType: 'waves'
};
const shape = { numericId: 2, type: 'shape', config: { ...style.config, zIndex: 1 } };

test.skipIf(!uri)(
    'the stored move is a dry run until applied, and finds nothing the second time (decision 88)',
    async () => {
        const client = await MongoClient.connect(uri!);
        const db = client.db('slide_backgrounds_' + crypto.randomUUID().replaceAll('-', ''));
        try {
            const projectId = new ObjectId();
            const head = {
                _id: new ObjectId(),
                projectId,
                isMutableHead: true,
                content: { slides: [{ id: 'a', layers: [style, shape] }] },
                canvasCheckpoints: [{ slideId: 'a', fingerprint: 'f', update: 'u' }],
                canvasHistory: 'h',
                _version: 3
            };
            const version = {
                _id: new ObjectId(),
                projectId,
                content: {
                    slides: [
                        { id: 'a', program: { kind: 'slide', name: 'Globe' }, layers: [style] },
                        { id: 'b', layers: [shape] }
                    ]
                },
                _version: 3
            };
            const plain = {
                _id: new ObjectId(),
                projectId,
                content: { slides: [{ id: 'c', layers: [shape] }] }
            };
            await db.collection('commits').insertMany([head, version, plain]);

            const dry = await moveStoredBackgrounds(db, false);
            expect(dry.map((r) => [r.id, r.workingCopy, r.slides])).toEqual([
                [String(head._id), true, 1],
                [String(version._id), false, 1]
            ]);
            expect(
                await db
                    .collection('commits')
                    .countDocuments({ 'content.slides.layers.type': 'background' })
            ).toBe(2);

            expect(await moveStoredBackgrounds(db, true)).toHaveLength(2);
            const read = (id: ObjectId) => db.collection('commits').findOne({ _id: id });
            const movedHead = (await read(head._id))!;
            expect(movedHead.content.slides[0].layers).toEqual([shape]);
            expect(movedHead.content.slides[0].program).toMatchObject({
                kind: 'builtin',
                style: 'waves'
            });
            expect(movedHead.canvasCheckpoints).toEqual([]);
            expect('canvasHistory' in movedHead).toBe(false);
            expect(movedHead._version).toBe(3);
            // A slide that ran a screen program keeps it.
            expect((await read(version._id))!.content.slides[0]).toEqual({
                id: 'a',
                program: { kind: 'slide', name: 'Globe' },
                layers: []
            });
            expect(await moveStoredBackgrounds(db, true)).toEqual([]);
        } finally {
            await db.dropDatabase();
            await client.close();
        }
    },
    30_000
);
