import { expect, test } from 'bun:test';

import { projectLibraryCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId } from 'mongodb';

import { batch, staffFilters, type BulkAction } from '../lib/projectLibrary';
import {
    applyBatch,
    matchingIds,
    staffPage,
    staffOptions,
    editLibrary,
    staffDetail,
    projectMatch
} from './projectLibrary';

test('search treats punctuation as literal text and only accepts known filters', () => {
    const filters = staffFilters.parse({ q: 'a.*[x]', sort: 'name', $where: 'unexpected' });
    expect(filters).toEqual({ q: 'a.*[x]', sort: 'name' });
    const pattern = projectMatch(filters).$or[0].name;
    expect(pattern.test('a.*[x]')).toBe(true);
    expect(pattern.test('abx')).toBe(false);
    expect(
        batch.safeParse({
            operation: crypto.randomUUID(),
            ids: [new ObjectId().toHexString()],
            preview: false,
            action: { type: 'access', email: 'a@example.org', role: 'owner' }
        }).success
    ).toBe(false);
});

// Set LIBRARY_TEST_MONGO to a disposable MongoDB URI. Use a new database per run.
const uri = process.env.LIBRARY_TEST_MONGO;
test.skipIf(!uri)('staff library pagination, isolation, views and batch safeguards', async () => {
    const client = new MongoClient(uri!);
    const db = client.db('library_test_' + new ObjectId().toHexString());
    const actor = { email: 'op@example.org', role: 'operator' };
    const other = 'other@example.org';
    const ids = Array.from({ length: 4 }, () => new ObjectId());
    const [first, second, third, fourth] = ids.map(String) as [string, string, string, string];
    const pub = new ObjectId();
    const projects = projectLibraryCollections(db).projects;
    const changed: string[] = [];
    const run = (action: BulkAction, preview = false) =>
        applyBatch(
            db,
            actor,
            { ids: ids.map(String), preview, operation: crypto.randomUUID(), action },
            async (id) => {
                changed.push(id);
            }
        );
    try {
        await projects.insertMany(
            ids.map((_id, j) => ({
                _id,
                name: 'Demo',
                description: 'Rare [item]',
                createdBy: other,
                updatedAt: 100,
                createdAt: 90,
                visibility: 'private',
                authorOrganisation: 'Lab',
                tags: ['ocean'],
                collaborators: [{ email: j === 1 ? other : actor.email, role: 'owner' }],
                defaultStageId: 'main',
                stages: [
                    { id: 'other', publishedCommitId: pub },
                    {
                        id: 'main',
                        publishedCommitId: j === 0 ? null : pub,
                        headCommitId: j === 2 ? new ObjectId() : pub
                    }
                ]
            }))
        );
        const page = await staffPage(db, { filters: { q: '[item]', sort: 'name' }, limit: 2 });
        expect(page.total).toBe(4);
        const next = await staffPage(db, {
            filters: { q: '[item]', sort: 'name' },
            limit: 2,
            cursor: page.next
        });
        expect(new Set([...page.items, ...next.items].map((i) => i.id)).size).toBe(4);
        expect(
            (
                await staffPage(db, {
                    filters: { owner: actor.email, publication: 'published' },
                    limit: 4
                })
            ).total
        ).toBe(2);
        expect(
            (await staffPage(db, { filters: { publication: 'draft' }, limit: 4 })).items[0]?.id
        ).toBe(first);
        expect(await matchingIds(db, { publication: 'draft' })).toEqual([first]);
        const label = await editLibrary(db, actor.email, {
            action: 'create',
            item: { kind: 'label', colour: 'red', name: 'Staff only' }
        });
        const collection = await editLibrary(db, actor.email, {
            action: 'create',
            item: { kind: 'collection', name: 'Summer', parent: undefined }
        });
        expect(
            (await staffOptions(db, actor.email)).items.find((i) => i.id === collection)
        ).not.toHaveProperty('parent');
        const view = await editLibrary(db, actor.email, {
            action: 'create',
            item: { kind: 'view', name: 'Private', shared: false, filters: { label } }
        });
        expect((await staffOptions(db, other)).items.map((i) => i.id)).not.toContain(view);
        expect((await staffOptions(db, actor.email)).items.map((i) => i.id)).toContain(view);
        const denied = await editLibrary(db, other, { action: 'remove', id: view }).catch(
            (e: unknown) => e
        );
        expect(denied).toBeInstanceOf(Error);
        await editLibrary(db, actor.email, { action: 'note', id: first, note: 'Reminder' });
        await run({ type: 'label', ids: [label], remove: false });
        expect(
            (await run({ type: 'label', ids: [label], remove: false }, true)).every((r) => r.reason)
        ).toBe(true);
        const secondLabel = await editLibrary(db, actor.email, {
            action: 'create',
            item: { kind: 'label', colour: 'green', name: 'Ready' }
        });
        const extra = await editLibrary(db, actor.email, {
            action: 'create',
            item: { kind: 'label', colour: 'blue', name: 'Extra' }
        });
        const action = { type: 'label' as const, ids: [secondLabel, extra], remove: false };
        await applyBatch(
            db,
            actor,
            { action, ids: [first], operation: crypto.randomUUID(), preview: false },
            async () => {}
        );
        expect(await matchingIds(db, { labels: [label, secondLabel] })).toEqual([first]);
        await editLibrary(db, actor.email, {
            action: 'rename',
            id: secondLabel,
            name: 'Done',
            colour: 'purple'
        });
        expect(
            (await staffOptions(db, actor.email)).items.find((l) => l.id === secondLabel)
        ).toMatchObject({ name: 'Done', colour: 'purple' });
        await run({ ...action, remove: true });
        expect(await matchingIds(db, { labels: [secondLabel] })).toHaveLength(0);
        expect(await matchingIds(db, { labels: [label] })).toHaveLength(4);
        await run({ type: 'collection', id: collection, remove: false });
        expect((await staffPage(db, { filters: { label, collection }, limit: 2 })).total).toBe(4);
        expect((await staffDetail(db, first)).note).toBe('Reminder');
        const project = await projects.findOne({ _id: ids[0] });
        expect(project?.updatedAt).toBe(100);
        expect(project).not.toHaveProperty('labels');
        expect(project).not.toHaveProperty('note');
        await editLibrary(db, actor.email, { action: 'remove', id: collection });
        expect((await staffPage(db, { filters: { collection: 'none' }, limit: 2 })).total).toBe(4);
        await projectLibraryCollections(db).signage.insertOne({ entries: [{ projectId: third }] });
        changed.length = 0;
        const preview = await run({ type: 'archive' }, true);
        expect(preview.filter((r) => r.reason).map((r) => r.id)).toEqual([second, third]);
        expect(changed).toHaveLength(0);
        await run({ type: 'archive' });
        expect(changed).toEqual([first, fourth]);
        expect((await staffPage(db, { filters: { archived: true }, limit: 4 })).total).toBe(2);
        await run({ type: 'restore' });
        expect((await staffPage(db, { filters: {}, limit: 4 })).total).toBe(4);
        await run({ type: 'access', email: actor.email, role: 'viewer' });
        expect((await staffDetail(db, first)).collaborators).toEqual([
            { email: actor.email, role: 'owner' }
        ]);
        expect((await staffDetail(db, second)).collaborators).toHaveLength(2);
    } finally {
        await db.dropDatabase();
        await client.close();
    }
});
