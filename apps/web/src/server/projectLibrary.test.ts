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
// CI provides a replica set. A missing URI there must fail instead of skipping.
if (process.env.CI && !uri) throw Error('Set LIBRARY_TEST_MONGO to a disposable replica set');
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
        await projects.updateOne({ _id: ids[0] }, { $set: { tags: ['ocean', 'reef'] } });
        const options = await staffOptions(db, actor.email);
        expect(options.tags).toEqual(['ocean', 'reef']);
        expect(options.owners).toContain(other);
        const facets = {
            tags: ['reef', 'ocean'],
            organisations: ['Lab', 'Studio'],
            owners: [actor.email, other]
        };
        expect(await matchingIds(db, facets)).toHaveLength(4);
        expect(await matchingIds(db, { ...facets, everyTag: true })).toEqual([first]);
        expect(
            (await staffPage(db, { filters: { ...facets, owners: [other] }, limit: 10 })).items.map(
                (r) => r.id
            )
        ).toEqual([second]);
        expect(await matchingIds(db, { tag: 'reef', organisation: 'Lab' })).toEqual([first]);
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

test.skipIf(!uri)('content scope, mutable heads, metadata and conditional undo', async () => {
    const client = new MongoClient(uri!);
    const db = client.db('pilot_test_' + new ObjectId().toHexString());
    const { projects, commits, metadata } = projectLibraryCollections(db);
    const actor = { email: 'op@example.org', role: 'operator' };
    const projectId = new ObjectId(),
        head = new ObjectId(),
        pub = new ObjectId(),
        id = String(projectId);
    const run = (action: BulkAction, operation = crypto.randomUUID(), user = actor) =>
        applyBatch(db, user, { action, ids: [id], operation, preview: false }, async () => {});
    try {
        await projects.insertOne({
            _id: projectId,
            name: 'Test',
            tags: ['Blue'],
            createdAt: 1,
            updatedAt: 1,
            stages: [{ id: 'main', headCommitId: head, publishedCommitId: pub }],
            collaborators: [{ email: actor.email, role: 'editor' }]
        });
        await commits.insertMany([
            {
                _id: head,
                projectId,
                contentRevision: 1,
                content: {
                    slides: [
                        {
                            name: 'Launch',
                            id: '1',
                            layers: [
                                {
                                    type: 'text',
                                    textState: JSON.stringify({
                                        root: {
                                            children: [
                                                {
                                                    type: 'paragraph',
                                                    children: [
                                                        { text: 'Lex' },
                                                        { text: 'ical test' }
                                                    ]
                                                }
                                            ]
                                        }
                                    })
                                },
                                { type: 'text', textHtml: '<p>A &amp; <b>B</b></p>' },
                                { type: 'image', url: 'data:image/svg+xml,NOTINDEXED' },
                                { type: 'image', url: '/file/Rare%20photo.png?key=ignoreme' }
                            ]
                        }
                    ]
                }
            },
            { _id: pub, projectId, content: { slides: [{ id: '2', name: 'Live only' }] } }
        ]);
        const query = (q: string) => matchingIds(db, { q }, actor);
        const page = await staffPage(db, { filters: { q: 'A & B' }, limit: 10 }, actor);
        expect(page.items[0]?.hits?.[0]).toMatchObject({
            stage: 'main',
            slideId: '1',
            editable: true
        });
        expect(await query('Lexical test')).toEqual([id]);
        expect(await query('rare photo')).toEqual([id]);
        expect(await query('ignoreme')).toEqual([]);
        expect(await query('NOTINDEXED')).toEqual([]);
        const assets = projectLibraryCollections(db).assets;
        await assets.insertOne({
            projectId,
            url: '/file/Rare%20photo.png',
            name: 'Exhibit source'
        });
        expect(await query('Exhibit source')).toEqual([id]);
        await assets.updateOne({ projectId }, { $set: { name: 'New filename' } });
        expect(await query('Exhibit source')).toEqual([]);
        expect(await query('New filename')).toEqual([id]);
        await assets.updateOne({ projectId }, { $set: { hidden: true } });
        expect(await query('New filename')).toEqual([]);
        expect(await matchingIds(db, { q: 'Live only', scope: 'draft' }, actor)).toEqual([]);
        expect(await matchingIds(db, { q: 'Live only', scope: 'published' }, actor)).toEqual([id]);
        await commits.updateOne(
            { _id: head },
            { $set: { contentRevision: 2, 'content.slides.0.name': 'Changed' } }
        );
        expect(await query('Launch')).toEqual([]);
        expect(await query('Changed')).toEqual([id]);
        const rules = [
            { field: 'name' as const, value: 'other' },
            { field: 'tags' as const, value: 'blue' }
        ];
        expect(await matchingIds(db, { rules })).toEqual([]);
        expect(await matchingIds(db, { rules, anyRule: true })).toEqual([id]);
        const label = await editLibrary(db, actor.email, {
            action: 'create',
            item: { kind: 'label', name: 'Ready', colour: 'grey' }
        });
        const operation = crypto.randomUUID(),
            undo = { type: 'undo' as const, operation };
        await run({ type: 'label', ids: [label], remove: false }, operation);
        expect(
            (await run(undo, crypto.randomUUID(), { ...actor, email: 'other' }))[0]?.reason
        ).toBeTruthy();
        expect((await run(undo))[0]?.reason).toBeUndefined();
        expect((await metadata.findOne({ _id: projectId }))?.labels).toEqual([]);
        expect((await run(undo))[0]?.reason).toBeTruthy();
        const op = crypto.randomUUID();
        await run({ type: 'label', ids: [label], remove: false }, op);
        await run({ type: 'label', ids: [label], remove: true });
        expect((await run({ type: 'undo', operation: op }))[0]?.reason).toBeTruthy();
        await editLibrary(db, actor.email, { action: 'note', id, note: 'Confidential status' });
        expect(await matchingIds(db, { scope: 'notes', q: 'Confidential' }, actor)).toEqual([id]);
        expect(await matchingIds(db, { scope: 'metadata', q: 'Confidential' }, actor)).toEqual([]);
        const change = {
            type: 'metadata' as const,
            field: 'tags' as const,
            value: 'one, two, one'
        };
        await run(change);
        expect((await projects.findOne({ _id: projectId }))?.tags).toEqual(['one', 'two']);
        await projects.updateOne({ _id: projectId }, { $set: { 'stages.0.archivedAt': 5 } });
        expect(await query('Changed')).toEqual([]);
        await projects.updateOne(
            { _id: projectId },
            { $set: { collaborators: [] }, $unset: { 'stages.0.archivedAt': '' } }
        );
        expect(await query('Changed')).toEqual([]);
        expect((await staffPage(db, { filters: { q: 'Changed' }, limit: 10 }, actor)).total).toBe(
            0
        );
        expect((await run(change))[0]?.reason).toBe('Editor required');
        expect(await matchingIds(db, { q: 'Changed' }, { ...actor, role: 'admin' })).toEqual([id]);
    } finally {
        await db.dropDatabase();
        await client.close();
    }
});
