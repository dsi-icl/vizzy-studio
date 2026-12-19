// Use a disposable replica set. The parent creates and drops a fresh database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { DEFAULT_STAGE_LAYOUT } from '@repo/db/schema';
import { MongoClient, ObjectId } from 'mongodb';

const uri = process.env.VIZZY_TEST_MONGO;
if (!uri) throw Error('Set VIZZY_TEST_MONGO to a test replica set URI');
const name = 'vizzy_test_' + randomUUID().replaceAll('-', '');
const showId = new ObjectId();
const wallId = 'sign';
async function parent() {
    const url = new URL(uri!);
    url.pathname = '/' + name;
    const client = await MongoClient.connect(url.href, { serverSelectionTimeoutMS: 4000 });
    const testDb = client.db(name);
    const shows = testDb.collection('signageSlideshows'),
        walls = testDb.collection('walls');
    const project = new ObjectId(),
        commit = new ObjectId();
    const projectId = project.toHexString(),
        commitId = commit.toHexString();
    const secret = randomUUID();
    const env = {
        ...process.env,
        SERVER_DATABASE_URL: url.href,
        SERVER_AUTH_SECRET: secret,
        SERVER_CONFIG_ENCRYPTION_KEY: secret
    };
    function spawn(role: string) {
        return Bun.spawn([process.execPath, '--conditions=production', import.meta.path, role], {
            env,
            stdout: 'inherit',
            stderr: 'inherit'
        });
    }
    const workers: ReturnType<typeof spawn>[] = [];
    async function until(check: () => Promise<boolean>) {
        const end = Date.now() + 20000;
        while (!(await check())) {
            if (Date.now() > end)
                throw Error('Timeout: ' + JSON.stringify(await shows.findOne({})));
            await Bun.sleep(70);
        }
    }
    try {
        await testDb.collection('projects').insertOne({
            _id: project,
            _version: 2,
            stages: [{ id: 'main', publishedCommitId: commitId, layout: DEFAULT_STAGE_LAYOUT }]
        });
        await testDb.collection('commits').insertOne({
            _id: commit,
            _version: 3,
            stageId: 'main',
            projectId,
            content: {
                slides: ['first', 'second'].map((id, order) => ({
                    id,
                    order,
                    name: id,
                    layers: []
                }))
            }
        });
        const saved = await testDb.collection('commits').findOne({ _id: commit });
        assert(saved);
        await testDb
            .collection('commits')
            .insertOne({ ...saved, _id: new ObjectId(), parentId: commit, isMutableHead: true });
        await walls.insertOne({ wallId, _version: 2, name: wallId });
        await shows.insertOne({
            _id: showId,
            _version: 1,
            updatedAt: Date.now(),
            enabled: true,
            targetWallIds: [wallId],
            layout: DEFAULT_STAGE_LAYOUT,
            entries: ['first', 'second'].map((id) => ({ id, projectId, slideId: id })),
            defaultDisplayDurationMs: 15500,
            defaultGapDurationMs: 1500,
            gapMode: 'blank'
        });
        const initial = spawn('planner');
        workers.push(initial);
        await until(
            async () => !!(await walls.findOne({ bindingRevision: 1, boundSlideId: 'first' }))
        );
        const first = (await shows.findOne({}))!.planner;
        workers.push(spawn('planner'));
        await Bun.sleep(2500);
        assert.equal((await shows.findOne({}))!.planner.owner, first.owner);
        initial.kill(9);
        await initial.exited;
        await until(async () => !!(await shows.findOne({ 'planner.epoch': 2 })));
        const second = (await shows.findOne({}))!.planner;
        assert.notEqual(first.owner, second.owner);
        assert.equal(first.playback.deadline.getTime(), second.playback.deadline.getTime());
        assert.equal((await walls.findOne({}))!.bindingRevision, 1);
        console.log(
            'Planner failover retained the deadline and did not republish the current slide'
        );
        await until(
            async () => !!(await walls.findOne({ bindingRevision: 2, boundSlideId: null }))
        );
        await until(
            async () => !!(await walls.findOne({ bindingRevision: 3, boundSlideId: 'second' }))
        );
        console.log('One blank gap and one transition after recovery');
        await walls.updateOne(
            { wallId },
            { $set: { boundSource: 'live' }, $inc: { bindingRevision: 1 } }
        );
        await Bun.sleep(2600);
        assert.ok(await walls.findOne({ bindingRevision: 4, boundSource: 'live' }));
        await walls.updateOne(
            { wallId },
            { $set: { boundSource: null }, $inc: { bindingRevision: 1 } }
        );
        await until(
            async () =>
                !!(await walls.findOne({
                    bindingRevision: 6,
                    boundSource: 'signage',
                    boundSlideId: 'second'
                }))
        );
        await shows.updateOne({ _id: showId }, { $set: { enabled: false } });
        await until(async () => !!(await walls.findOne({ bindingRevision: 7, boundSource: null })));
        console.log('Live takeover, resume and disable passed');
        const jobs = spawn('jobs');
        workers.push(jobs);
        assert.equal(await jobs.exited, 0);
    } finally {
        for (const w of workers) if (w.exitCode === null) w.kill(9);
        await Promise.all(workers.map((w) => w.exited));
        await testDb.dropDatabase();
        await client.close();
    }
}
async function jobs() {
    const repo = await import('../src/lib/jobs/repo');
    const { collections, dbCol } = await import('../src/server/collections');
    const head = await dbCol.commits.findOne({ stageId: 'main', isMutableHead: true });
    assert.ok(head);
    const draft = {
        projectId: head.projectId,
        stageId: 'main',
        parentId: head.parentId,
        authorEmail: null,
        message: 'checkpoint',
        isAutoSave: false,
        isMutableHead: false,
        content: head.content
    };
    const saves = await Promise.allSettled(
        ['one', 'two'].map((message) =>
            dbCol.commits.saveHeadSnapshot(head.id, 0, { ...draft, message })
        )
    );
    assert.equal(saves.filter((s) => s.status === 'fulfilled').length, 1);
    assert.equal(await dbCol.commits.count({}), 3);
    await assert.rejects(dbCol.commits.updateSlides(head.id, [], 0));
    console.log(
        'One checkpoint committed, the conflicting snapshot rolled back and stale metadata was rejected'
    );
    const job = await repo.claimNextJob('other', 'wrong');
    assert.equal(job, null);
    const id = new ObjectId();
    await repo.enqueueJob({
        id,
        nodeId: 'local',
        type: 'process_image_asset',
        payload: { sourceFilename: 'test.jpg', uploadId: 'test', sourceExt: '.jpg' }
    });
    assert.equal(await repo.claimNextJob('wrong', 'other'), null);
    const claims = await Promise.all(['a', 'b'].map((k) => repo.claimNextJob(k, 'local')));
    assert.equal(claims.filter(Boolean).length, 1);
    const owner = claims.find(Boolean)!.leaseOwner!;
    assert.equal(await repo.heartbeatJob(id, owner), true);
    await collections.jobs.updateOne({ _id: id }, { $set: { leaseUntil: new Date(0) } });
    assert.equal(await repo.heartbeatJob(id, owner), false);
    assert.equal(await repo.completeJob(id, owner, {}), false);
    await repo.failJob(id, owner, 'late failure');
    assert.equal((await repo.getJobById(id))?.status, 'running');
    await repo.markStalledRunningJobs(120000);
    await collections.jobs.updateOne({ _id: id }, { $set: { runAfter: new Date(0) } });
    assert.equal((await repo.claimNextJob('replacement', 'local'))?.attempts, 2);
    assert.equal(await repo.completeJob(id, owner, {}), false);
    assert.equal(await repo.completeJob(id, 'replacement', {}), true);
    console.log(
        'Only an eligible worker claimed the job and expired attempts could not renew, fail or complete it'
    );
}
if (process.argv[2] === 'planner') {
    const { startSignageRunner } = await import('../src/server/signageRunner');
    startSignageRunner();
} else if (process.argv[2] === 'jobs') {
    await jobs();
    process.exit(0);
} else await parent();
