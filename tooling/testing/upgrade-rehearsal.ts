// Run on an offline snapshot with a read-only source account. No application services run.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

import { MongoClient, ObjectId, BSON } from 'mongodb';
import * as Y from 'yjs';

import { createCollections } from '../../packages/db/src/collections';

const from = process.env.VIZZY_UPGRADE_SOURCE;
const target = process.env.VIZZY_TEST_MONGO;
assert(from && target && /^mongodb:\/\/127\.0\.0\.1:\d+\/\?directConnection=true$/.test(target));
assert(new URL(from).pathname.length > 1 && new URL(from).host !== new URL(target).host);
const source = new MongoClient(from);
const client = new MongoClient(target);
const db = client.db('vizzy_rc_' + crypto.randomUUID().replaceAll('-', ''));
const repos = createCollections(db);
const names = ['projects', 'commits', 'walls', 'assets', 'ydocs', 'signageSlideshows'] as const;
// Raw BSON comparisons must bypass lazy repository migrations and never target a running gateway.
// oxlint-disable-next-line repo/no-direct-db-collection -- Only the randomly named disposable database.
const scratch = (name: (typeof names)[number]) => db.collection(name);
const snapshot = async () =>
    Promise.all(
        names.map(async (n) =>
            BSON.serialize({ docs: await scratch(n).find().sort({ _id: 1 }).toArray() })
        )
    );
try {
    const ports = await source
        .db()
        .collection('projects')
        .countDocuments({ customPort: { $ne: null } });
    assert.equal(ports, 0, 'Review port-based Serve projects before upgrading');
    for (const n of names) {
        const rows = await source.db().collection(n).find().toArray();
        if (rows.length) await scratch(n).insertMany(rows);
        console.log(
            n,
            rows.length,
            'outdated',
            rows.filter((r) => (r._version ?? 0) < repos[n].currentVersion).length
        );
        assert(!rows.some((r) => r._version > repos[n].currentVersion), 'Newer schema on ' + n);
    }
    // Fill two common gaps in small installations, only inside the scratch database.
    const date = new Date('2023-01-02T03:04:05Z');
    const scope = 'fixture-' + crypto.randomUUID();
    const document = new Y.Doc();
    document.getText('caption').insert(0, 'Opening slide');
    const concurrent = new Y.Doc();
    Y.applyUpdate(concurrent, Y.encodeStateAsUpdate(document));
    document.getText('caption').insert(0, 'Welcome · ');
    concurrent.getText('caption').insert(13, ' 🎥');
    Y.applyUpdate(document, Y.encodeStateAsUpdate(concurrent));
    const data = new BSON.Binary(Y.encodeStateAsUpdate(document));
    const legacy = { _version: 0, createdAt: date, updatedAt: date };
    await scratch('ydocs').insertOne({ ...legacy, scope, data, revision: 9 });
    const playlist = {
        ...legacy,
        _id: new ObjectId(),
        name: scope,
        enabled: true,
        deletedAt: null,
        layout: { columns: 2, rows: 1, screenWidth: 1920, screenHeight: 1080 },
        entries: ['first', 'second'].map((slideId, i) => ({
            id: crypto.randomUUID(),
            slideId,
            projectId: 'p',
            displayDurationMs: 5000 + i * 1000,
            gapDurationMs: 400
        })),
        createdBy: 'fixture@example.invalid',
        collaborators: [{ email: 'editor@example.invalid', role: 'editor' }],
        targetWallIds: [scope],
        defaultDisplayDurationMs: 5000,
        defaultGapDurationMs: 200,
        gapMode: 'hold'
    };
    await scratch('signageSlideshows').insertOne(playlist);
    const before = await snapshot();
    const samples = ['gallery', 'signage', 'live', 'incomplete'].map((s, i) => ({
        _id: new ObjectId(),
        wallId: 'fixture-' + s,
        _version: 2,
        boundSource: i === 3 ? 'gallery' : s,
        boundProjectId: 'p',
        boundCommitId: 'c',
        boundSlideId: i === 3 ? null : 's'
    }));
    await scratch('walls').insertMany(samples);
    const migrate = async () => {
        const upgraded = await Promise.all([
            repos.walls.upgradeLegacyBindings(),
            repos.walls.upgradeLegacyBindings()
        ]);
        for (const n of names) {
            await repos[n].find();
            for (
                let i = 0;
                await scratch(n).countDocuments({ _version: { $ne: repos[n].currentVersion } });
                i++
            ) {
                assert(i < 100, 'Migration writeback failed on ' + n);
                await wait(50);
            }
        }
        return upgraded.reduce((sum, r) => sum + r.modifiedCount, 0);
    };
    assert((await migrate()) >= 4);
    for (const row of samples) {
        const updated = await scratch('walls').findOne({ _id: row._id });
        assert.equal(updated?.bindingRevision, 1);
        assert.equal(
            updated?.boundProjectId,
            row.boundSlideId && ['gallery', 'signage'].includes(row.boundSource) ? 'p' : null
        );
    }
    const migrated = await repos.ydocs.findByScope(scope);
    assert.equal(migrated?.createdAt, date.getTime());
    const bytes = await repos.ydocs.findDataByScope(scope);
    assert(bytes);
    const decoded = new Y.Doc();
    Y.applyUpdate(decoded, bytes.buffer);
    assert.equal(decoded.getText('caption').toString(), 'Welcome · Opening slide 🎥');
    assert.deepEqual(Y.encodeStateVector(decoded), Y.encodeStateVector(document));
    assert.equal((await scratch('ydocs').findOne({ scope }))?.revision, 9);
    const show = await repos.signageSlideshows.findById(playlist._id.toHexString());
    assert.equal(show?.updatedAt, date.getTime());
    assert.deepEqual(show?.entries, playlist.entries);
    assert.deepEqual(show?.targetWallIds, playlist.targetWallIds);
    assert.deepEqual(show?.collaborators, playlist.collaborators);
    assert.equal(show?.enabled, true);
    const first = await snapshot();
    assert.equal(await migrate(), 0);
    assert(
        (await snapshot()).every((bytes, i) => Buffer.from(bytes).equals(first[i]!)),
        'Second pass changed documents'
    );
    for (const [i, n] of names.entries()) {
        const rows = BSON.deserialize(before[i]!).docs;
        for (const doc of rows) {
            if (n === 'projects' && doc._version === 2)
                Object.assign(doc, { _version: 3, workspaceVersion: 1 });
            if (
                doc._version === repos[n].currentVersion &&
                !(n === 'walls' && doc.boundProjectId && doc.bindingRevision === undefined)
            ) {
                assert(
                    Buffer.from(BSON.serialize(doc)).equals(
                        BSON.serialize((await scratch(n).findOne({ _id: doc._id }))!)
                    ),
                    n + ' changed unexpectedly'
                );
            }
        }
        await scratch(n).deleteMany({});
        const original = BSON.deserialize(before[i]!).docs;
        if (original.length) await scratch(n).insertMany(original);
    }
    assert(
        (await snapshot()).every((bytes, i) => Buffer.from(bytes).equals(before[i]!)),
        'Snapshot replay mismatch'
    );
    console.log(
        'PASS legacy Yjs and signage, binding races, repository reads, second pass and BSON document replay'
    );
} finally {
    try {
        await db.dropDatabase();
    } finally {
        await Promise.all([source.close(), client.close()]);
    }
}
