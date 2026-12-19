import { expect, test } from 'bun:test';

import { MongoClient, ObjectId } from 'mongodb';

import { CommitsCollection } from './commits.collection';

const uri = process.env.VIZZY_TEST_MONGO;

test.skipIf(!uri)(
    'two gateways opening one branch working copy at once get the same one',
    async () => {
        const client = await MongoClient.connect(uri!);
        const db = client.db('working_copy_' + crypto.randomUUID().replaceAll('-', ''));
        try {
            // Two collection objects, as two gateways would have.
            const [a, b] = [new CommitsCollection(db), new CommitsCollection(db)];
            const copy = (author: string) => ({
                workspaceBranch: 'b'.repeat(32),
                projectId: '0123456789abcdef01234567',
                stageId: 'main',
                parentId: null,
                authorEmail: author,
                message: 'HEAD',
                content: { slides: [] },
                isAutoSave: false,
                isMutableHead: true
            });
            const opened = await Promise.all([
                a.insertBranchWorkingCopy(copy('a@test.local')),
                b.insertBranchWorkingCopy(copy('b@test.local'))
            ]);
            expect(opened.filter((o) => o.created)).toHaveLength(1);
            expect(opened[0].commit.id).toBe(opened[1].commit.id);
            expect(await db.collection('commits').countDocuments()).toBe(1);
            // Another format, another branch or a saved version is not the same working copy.
            await a.insertBranchWorkingCopy({ ...copy('a@test.local'), stageId: 'other' });
            await a.insertBranchWorkingCopy({
                ...copy('a@test.local'),
                workspaceBranch: 'c'.repeat(32)
            });
            await a.insert({ ...copy('a@test.local'), isMutableHead: false });
            expect(await db.collection('commits').countDocuments()).toBe(4);
        } finally {
            await db.dropDatabase();
            await client.close();
        }
    },
    30_000
);

test.skipIf(!uri)(
    'duplicate working copies already stored are archived before the index is built',
    async () => {
        const client = await MongoClient.connect(uri!);
        const db = client.db('working_copy_' + crypto.randomUUID().replaceAll('-', ''));
        try {
            const projectId = new ObjectId();
            const copy = (updatedAt: number) => ({
                _id: new ObjectId(),
                projectId,
                stageId: 'main',
                workspaceBranch: 'b'.repeat(32),
                parentId: null,
                authorEmail: null,
                message: 'HEAD',
                content: { slides: [{ id: 's', order: 0, name: String(updatedAt), layers: [] }] },
                isAutoSave: false,
                isMutableHead: true,
                createdAt: 1,
                updatedAt,
                _version: 3
            });
            const [older, newer] = [copy(10), copy(20)];
            await db.collection('commits').insertMany([older, newer]);
            await db.collection('projects').insertOne({ _id: projectId, stages: [{ id: 'main' }] });

            const opened = await new CommitsCollection(db).insertBranchWorkingCopy({
                workspaceBranch: 'b'.repeat(32),
                projectId: String(projectId),
                stageId: 'main',
                parentId: null,
                authorEmail: 'a@test.local',
                message: 'HEAD',
                content: { slides: [] },
                isAutoSave: false,
                isMutableHead: true
            });
            // The most recently updated copy is the one working copy; the other is kept, archived.
            expect(opened).toMatchObject({ created: false, commit: { id: String(newer._id) } });
            const rows = await db.collection('commits').find().sort({ updatedAt: 1 }).toArray();
            expect(rows).toHaveLength(2);
            const archived = rows.find((r) => r._id.equals(older._id))!;
            expect(archived.isMutableHead).toBe(false);
            expect(archived.message).toBe(
                `Archived duplicate working copy (kept ${String(newer._id)})`
            );
            expect(archived.content).toEqual(older.content);
            expect((await db.collection('commits').indexes()).map((index) => index.name)).toContain(
                'one_working_copy_per_branch'
            );
        } finally {
            await db.dropDatabase();
            await client.close();
        }
    },
    30_000
);
