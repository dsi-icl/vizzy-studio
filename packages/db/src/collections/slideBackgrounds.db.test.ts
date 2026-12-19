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
            expect(dry.map((r) => [r.id, r.workingCopy, r.slides, r.action])).toEqual([
                [String(head._id), true, 1, 'moved'],
                [String(version._id), false, 1, 'moved']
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

test.skipIf(!uri)(
    'the stored move never rewrites a published, pinned or wall-bound commit',
    async () => {
        const client = await MongoClient.connect(uri!);
        const db = client.db('slide_backgrounds_' + crypto.randomUUID().replaceAll('-', ''));
        try {
            const projectId = new ObjectId();
            const saved = (extra: object = {}) => ({
                _id: new ObjectId(),
                projectId,
                stageId: 'main',
                isMutableHead: false,
                content: { slides: [{ id: 'a', layers: [style, shape] }] },
                _version: 3,
                ...extra
            });
            const published = saved();
            const released = saved({ releaseNumber: 4, releaseArtifact: 'canvas' });
            const pinned = saved();
            const bound = saved();
            // The format's head is published too: its next edit would copy the old layers.
            const branch = 'b'.repeat(32);
            const head = saved({ workspaceBranch: branch });
            await db
                .collection('commits')
                .insertMany([published, released, pinned, bound, head].map((c) => ({ ...c })));
            await db.collection('projects').insertOne({
                _id: projectId,
                stages: [
                    { id: 'main', headCommitId: head._id, publishedCommitId: published._id },
                    { id: 'other', headCommitId: null, publishedCommitId: head._id }
                ]
            });
            await db
                .collection<{ _id: string }>('workspaceReleases')
                .insertOne({ _id: String(pinned._id) });
            await db.collection('walls').insertOne({ boundCommitId: String(bound._id) });

            const dry = await moveStoredBackgrounds(db, false);
            expect(dry.map((r) => [r.id, r.action])).toEqual([
                [String(published._id), 'kept'],
                [String(released._id), 'kept'],
                [String(pinned._id), 'kept'],
                [String(bound._id), 'kept'],
                [String(head._id), 'kept'],
                [String(head._id), 'copied']
            ]);
            const applied = await moveStoredBackgrounds(db, true);
            const copy = applied.find((r) => r.action === 'copied')!;
            expect(copy.from).toBe(String(head._id));
            for (const commit of [published, released, pinned, bound, head])
                expect(await db.collection('commits').findOne({ _id: commit._id })).toEqual(commit);
            const written = (await db
                .collection('commits')
                .findOne({ _id: new ObjectId(copy.id) }))!;
            expect(written).toMatchObject({
                parentId: head._id,
                stageId: 'main',
                workspaceBranch: branch,
                isMutableHead: true
            });
            expect(written.content.slides[0].layers).toEqual([shape]);
            expect(written.content.slides[0].program).toMatchObject({ style: 'waves' });
            const project = (await db.collection('projects').findOne({ _id: projectId }))!;
            expect(project.stages[0].headCommitId).toEqual(written._id);
            // Nothing new the second time: the kept commits stay kept, the head is now the copy.
            expect(
                (await moveStoredBackgrounds(db, true)).filter((r) => r.action !== 'kept')
            ).toEqual([]);
        } finally {
            await db.dropDatabase();
            await client.close();
        }
    },
    30_000
);
