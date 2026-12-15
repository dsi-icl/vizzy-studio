import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { createCollections } from '@repo/db/collections';
import { MongoClient, ObjectId } from 'mongodb';

import { persistRelease } from '../src/server/workspace/pin';
import type { Release } from '../src/server/workspace/runs';
const uri = process.env.VIZZY_TEST_MONGO;
if (!uri) throw Error('Set a disposable replica set URI');
const client = await MongoClient.connect(uri);
// Keep raw seed documents and rollback assertions in a fresh fixture database.
const fixtureDb = client.db('vizzy_publish_' + randomUUID().replaceAll('-', ''));
const { projects, commits } = createCollections(fixtureDb);
const releases = fixtureDb.collection<Release>('workspaceReleases');
const p = new ObjectId(),
    project = String(p),
    stage = 'main';
const snapshots = [new ObjectId(), new ObjectId()];
const make = (i: number): Release => ({
    _id: String(snapshots[i]),
    stage,
    project,
    artifact: String(i).repeat(64),
    source: String(i).repeat(40),
    tasks: [],
    backend: true,
    approvedBy: 'fixture',
    created: new Date()
});
try {
    await fixtureDb.collection('projects').insertOne({
        _id: p,
        _version: 3,
        stages: [{ id: stage, publishedCommitId: null }],
        defaultStageId: stage
    });
    const head = new ObjectId();
    const draft = {
        projectId: project,
        stageId: stage,
        parentId: null,
        authorEmail: 'fixture',
        message: 'release',
        isMutableHead: false,
        isAutoSave: false,
        content: { slides: [{ id: 'one', name: 'First', order: 0, layers: [] }] }
    };
    const raw = fixtureDb.collection('commits');
    await raw.insertOne({
        ...draft,
        _id: head,
        projectId: p,
        isMutableHead: true,
        contentRevision: 0,
        _version: 3
    });
    const freeze = (version: number, id: ObjectId) =>
        commits.saveHeadSnapshot(String(head), version, draft, undefined, String(id));
    // A stale browser can insert the candidate inside the transaction, but must
    // leave no orphan when advancing the editor head fails.
    await assert.rejects(freeze(1, snapshots[0]), /Working copy changed/);
    assert.equal(await raw.countDocuments(), 1);
    assert.equal(await freeze(0, snapshots[0]), String(snapshots[0]));
    // Simulate an interrupted response and rediscover the durable snapshot on another connection.
    const observer = await MongoClient.connect(uri!);
    try {
        const seen = await observer
            .db(fixtureDb.databaseName)
            .collection('commits')
            .findOne({ _id: head }, { readConcern: { level: 'majority' } });
        assert.equal(String(seen?.parentId), String(snapshots[0]));
        assert.equal(seen?.contentRevision, 1);
    } finally {
        await observer.close();
    }
    await assert.rejects(freeze(0, new ObjectId()), /Working copy changed/);
    assert.equal(await raw.countDocuments(), 2);
    assert.equal(
        await commits.saveHeadSnapshot(
            String(head),
            1,
            { ...draft, parentId: String(snapshots[0]) },
            undefined,
            String(snapshots[1])
        ),
        String(snapshots[1])
    );
    const fixture = { client, releases };
    const left = make(0),
        right = make(1);
    // Inject a failure after the seal and before the insert. The transaction should erase the seal.
    await assert.rejects(
        persistRelease(
            fixture,
            {
                async sealRelease(id, artifact, session) {
                    await commits.sealRelease(id, artifact, session);
                    throw Error('interrupted');
                }
            },
            left
        ),
        /interrupted/
    );
    assert.equal(
        (await fixtureDb.collection('commits').findOne({ _id: snapshots[0] }))?.releaseArtifact,
        undefined
    );
    assert.equal(await releases.countDocuments(), 0);
    await assert.rejects(
        persistRelease(fixture, commits, left, async (session) => {
            assert.ok(await releases.findOne({ _id: left._id }, { session }));
            throw Error('audit unavailable');
        }),
        /audit unavailable/
    );
    assert.equal(await releases.countDocuments(), 0);
    assert.equal(
        (await fixtureDb.collection('commits').findOne({ _id: snapshots[0] }))?.releaseArtifact,
        undefined
    );
    await persistRelease(fixture, commits, left);
    await persistRelease(fixture, commits, { ...left, approvedBy: 'another' });
    assert.equal((await releases.findOne({ _id: left._id }))?.approvedBy, 'fixture');
    await assert.rejects(persistRelease(fixture, commits, { ...left, artifact: right.artifact }));
    await assert.rejects(persistRelease(fixture, commits, { ...left, stage: 'another' }));
    await persistRelease(fixture, commits, right);
    assert.equal((await projects.findById(project))?.stages[0].publishedCommitId, null);
    assert.equal((await raw.findOne({ _id: snapshots[0] }))?.releaseArtifact, left.artifact);
    const publish = (target: string, expected: string | null) =>
        projects.setStagePublishedCommit(project, stage, target, expected);
    const beforePublication = (await projects.findById(project))!;
    const race = await Promise.allSettled([publish(left._id, null), publish(right._id, null)]);
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    const winner = race[0].status === 'fulfilled' ? left._id : right._id;
    const other = winner === left._id ? right._id : left._id;
    await publish(winner, null);
    await assert.rejects(publish(other, null), /published revision changed/);
    const current = (id: string) => projects.taskStage(project, stage, id, false, undefined, true);
    assert.ok(await current(winner));
    assert.ok(!(await current(other)));
    await fixtureDb
        .collection('projects')
        .updateOne({ _id: p }, { $set: { defaultStageId: 'elsewhere' } });
    assert.ok(!(await current(winner)));
    await assert.rejects(
        projects.setStagePublishedCommit(project, stage, other, winner, true),
        /published revision changed/
    );
    await assert.rejects(
        projects.replaceStages(project, beforePublication.stages, stage, beforePublication),
        /Stages changed/
    );
    await fixtureDb
        .collection('projects')
        .updateOne({ _id: p }, { $set: { defaultStageId: stage } });
    await publish(other, winner);
    assert.ok(!(await current(winner)));
    assert.ok(await current(other));
    await publish(winner, other);
    await publish(winner, other);
    await assert.rejects(publish(other, other), /published revision changed/);
    assert.equal(String((await raw.findOne({ _id: head }))?.parentId), String(snapshots[1]));
    assert.equal((await projects.findById(project))?.stages[0].publishedCommitId, winner);
    assert.equal(await releases.countDocuments(), 2);
    console.log(
        'PASS interrupted freeze and pin, immutable retry, competing publishers, stale request and rollback'
    );
} finally {
    await fixtureDb.dropDatabase();
    await client.close();
}
