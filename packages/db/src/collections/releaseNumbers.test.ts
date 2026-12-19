import { expect, test } from 'bun:test';

import { MongoClient, ObjectId } from 'mongodb';

import { CommitsCollection } from './commits.collection';
import { numberExistingReleases, planReleaseNumbers } from './releaseNumbers';

test('existing releases are numbered per format in first-publish order, after the counter', () => {
    const { plan, refused } = planReleaseNumbers(
        [
            { id: 'b', projectId: 'p', stageId: 'wide', firstPublishedAt: 30, createdAt: 1 },
            { id: 'a', projectId: 'p', stageId: 'wide', firstPublishedAt: 10, createdAt: 2 },
            // No publish record: ordered by when it was saved.
            { id: 'c', projectId: 'p', stageId: 'wide', createdAt: 20 },
            { id: 'd', projectId: 'p', stageId: 'portrait', createdAt: 5 }
        ],
        new Map([['p:portrait', 4]])
    );
    expect(plan.map((r) => [r.id, r.releaseNumber])).toEqual([
        ['a', 1],
        ['c', 2],
        ['b', 3],
        ['d', 5]
    ]);
    expect(refused).toEqual([]);
});

test('a format whose numbered release came after an unnumbered one is refused, not inverted', () => {
    const { plan, refused } = planReleaseNumbers(
        [
            // A was first published before B, but B was published again after the upgrade.
            { id: 'a', projectId: 'p', stageId: 'wide', firstPublishedAt: 10, createdAt: 1 },
            {
                id: 'b',
                projectId: 'p',
                stageId: 'wide',
                firstPublishedAt: 20,
                createdAt: 2,
                releaseNumber: 1
            },
            // Here every unnumbered release came after the numbered ones: they follow on.
            {
                id: 'c',
                projectId: 'p',
                stageId: 'tall',
                firstPublishedAt: 10,
                createdAt: 1,
                releaseNumber: 1
            },
            { id: 'd', projectId: 'p', stageId: 'tall', firstPublishedAt: 20, createdAt: 2 }
        ],
        new Map([
            ['p:wide', 1],
            ['p:tall', 1]
        ])
    );
    expect(plan).toEqual([{ id: 'd', key: 'p:tall', releaseNumber: 2 }]);
    expect(refused.map((r) => r.key)).toEqual(['p:wide']);
});

const uri = process.env.VIZZY_TEST_MONGO;

async function fixture(run: (db: import('mongodb').Db) => Promise<void>) {
    const client = await MongoClient.connect(uri!);
    const db = client.db('release_numbers_' + crypto.randomUUID().replaceAll('-', ''));
    try {
        await run(db);
    } finally {
        await db.dropDatabase();
        await client.close();
    }
}

/** Publish with a stage write that succeeds; the number comes in the same transaction. */
const publish = (commits: CommitsCollection, id: ObjectId) =>
    commits.publishRelease(id.toHexString(), async () => {});

const refusal = (work: Promise<unknown>) =>
    work.then(
        () => 'accepted',
        (e: Error) => e.message
    );

const saved = (projectId: ObjectId, stageId: string, extra: object = {}) => ({
    _id: new ObjectId(),
    projectId,
    stageId,
    parentId: null,
    message: 'v',
    content: { slides: [] },
    isAutoSave: false,
    isMutableHead: false,
    createdAt: Date.now(),
    _version: 3,
    ...extra
});

test.skipIf(!uri)(
    'concurrent publishes get distinct numbers, one sequence per format, never reused',
    async () =>
        fixture(async (db) => {
            const commits = new CommitsCollection(db);
            const project = new ObjectId();
            const wide = Array.from({ length: 12 }, () => saved(project, 'wide'));
            const portrait = [saved(project, 'portrait'), saved(project, 'portrait')];
            await db.collection('commits').insertMany([...wide, ...portrait]);
            const numbers = await Promise.all(wide.map((c) => publish(commits, c._id)));
            expect([...numbers].sort((a, b) => a - b)).toEqual(
                Array.from({ length: 12 }, (_, i) => i + 1)
            );
            // Publishing the same version again keeps its number.
            expect(await publish(commits, wide[3]._id)).toBe(numbers[3]);
            // Concurrent publishes of one version agree on a single number.
            const same = await Promise.all(
                Array.from({ length: 5 }, () => publish(commits, portrait[0]._id))
            );
            expect(new Set(same).size).toBe(1);
            const next = await publish(commits, portrait[1]._id);
            expect(next).toBeGreaterThan(same[0]);
        }),
    30_000
);

test.skipIf(!uri)(
    'a refused publish takes no number, and the next publish does not skip one',
    async () =>
        fixture(async (db) => {
            const commits = new CommitsCollection(db);
            const project = new ObjectId();
            const raced = saved(project, 'wide');
            const next = saved(project, 'wide');
            await db.collection('commits').insertMany([raced, next]);
            // The conditional stage write fails, as when another publish changed the stage first.
            const changed = 'The published revision changed. Reload before publishing.';
            expect(
                await refusal(
                    commits.publishRelease(raced._id.toHexString(), async () => {
                        throw Error(changed);
                    })
                )
            ).toBe(changed);
            const number = async (c: { _id: ObjectId }) =>
                (await db.collection('commits').findOne({ _id: c._id }))?.releaseNumber;
            expect(await number(raced)).toBeUndefined();
            expect(await db.collection('releaseSequences').countDocuments()).toBe(0);
            expect(await publish(commits, next._id)).toBe(1);
            expect(await number(raced)).toBeUndefined();
        }),
    30_000
);

test.skipIf(!uri)(
    'a working copy or autosave is refused a release number',
    async () =>
        fixture(async (db) => {
            const commits = new CommitsCollection(db);
            const project = new ObjectId();
            const head = saved(project, 'wide', { isMutableHead: true });
            const auto = saved(project, 'wide', { isAutoSave: true });
            await db.collection('commits').insertMany([head, auto]);
            expect(await refusal(publish(commits, head._id))).toContain(
                'Only saved versions are published'
            );
            expect(await refusal(publish(commits, auto._id))).toContain(
                'Only saved versions are published'
            );
            expect(await db.collection('releaseSequences').countDocuments()).toBe(0);
        }),
    30_000
);

test.skipIf(!uri)(
    'the backfill numbers published versions in publish order',
    async () =>
        fixture(async (db) => {
            const project = new ObjectId();
            const first = saved(project, 'wide', { createdAt: 3 });
            const second = saved(project, 'wide', { createdAt: 1 });
            const current = saved(project, 'wide', { createdAt: 2 });
            const never = saved(project, 'wide', { createdAt: 0 });
            // Sealed by a publish attempt that was then refused: never published, not a release.
            const sealed = saved(project, 'wide', { createdAt: 4, releaseArtifact: 'canvas' });
            await db.collection('commits').insertMany([first, second, current, never, sealed]);
            await db.collection('projects').insertOne({
                _id: project,
                stages: [{ id: 'wide', publishedCommitId: current._id }]
            });
            await db.collection('audits').insertMany([
                {
                    action: 'STAGE_PUBLISHED',
                    createdAt: 100,
                    changes: { stageId: 'wide', publishedCommitId: first._id.toHexString() }
                },
                {
                    action: 'STAGE_PUBLISHED',
                    createdAt: 200,
                    changes: { stageId: 'wide', publishedCommitId: second._id.toHexString() }
                },
                {
                    action: 'STAGE_PUBLISHED',
                    createdAt: 300,
                    changes: { stageId: 'wide', publishedCommitId: current._id.toHexString() }
                },
                {
                    action: 'STAGE_PUBLISHED',
                    createdAt: 400,
                    changes: { stageId: 'wide', publishedCommitId: first._id.toHexString() }
                }
            ]);
            const dry = await numberExistingReleases(db, false);
            expect(dry.plan.length).toBe(3);
            expect(
                await db.collection('commits').countDocuments({ releaseNumber: { $exists: true } })
            ).toBe(0);
            // Two backfills racing number each release once and leave no gap.
            const runs = await Promise.all([
                numberExistingReleases(db, true),
                numberExistingReleases(db, true)
            ]);
            expect(runs.flatMap((r) => r.plan).length).toBe(3);
            const number = async (c: { _id: ObjectId }) =>
                (await db.collection('commits').findOne({ _id: c._id }))?.releaseNumber;
            expect([await number(first), await number(second), await number(current)]).toEqual([
                1, 2, 3
            ]);
            expect(await number(never)).toBeUndefined();
            expect(await number(sealed)).toBeUndefined();
            expect((await db.collection('releaseSequences').findOne({}))?.last).toBe(3);
            // Repeating it changes nothing, and the next publish continues the sequence.
            expect(await numberExistingReleases(db, true)).toEqual({ plan: [], refused: [] });
            expect(await publish(new CommitsCollection(db), never._id)).toBe(4);
        }),
    30_000
);
