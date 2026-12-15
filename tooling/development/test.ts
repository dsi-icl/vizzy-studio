import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { MongoClient } from 'mongodb';

import type { ObjectStore } from '../../apps/web/src/lib/assetStorage';
import { developmentCollections } from '../../packages/db/src/collections/development.collection';
import { uri, ports } from './catalog';
import { seed, grantDevInputs } from './seed';
const client = new MongoClient(uri);
const name = 'vizzy_dev_test_' + randomBytes(12).toString('hex');
const db = client.db(name);
const records = developmentCollections(db);
const files = new Map<string, Blob>();
const store = {
    async put(key: string, value: Blob) {
        files.set(key, value);
    },
    async read(key: string) {
        return new Response(files.get(key));
    },
    async size(key: string) {
        return files.get(key)?.size ?? null;
    }
} as ObjectStore;
const key = randomBytes(32).toString('hex');
try {
    const result = await seed(client, db, store, key);
    assert.deepEqual(result, { users: 4, walls: 5, projects: 10, workspaces: 2 });
    assert.equal(await records.commits.countDocuments(), 17);
    assert.equal(await records.assets.countDocuments(), 2);
    const c = records.config;
    assert((await c.findOne({ key: 'smtp.pass' }))?.secret);
    await c.updateOne({ key: 'smtp.host' }, { $set: { value: 'preserved' } });
    await records.projects.updateOne({ name: 'Welcome to Vizzy' }, { $set: { name: 'Preserved' } });
    await records.walls.updateOne({ wallId: 'dev-lab' }, { $set: { notes: 'Preserved' } });
    await records.user.updateOne(
        { role: 'admin' },
        { $set: { email: 'existing@example.test', name: 'Existing administrator' } }
    );
    const snapshot = async () =>
        Promise.all(
            (
                [
                    'projects',
                    'user',
                    'config',
                    'commits',
                    'assets',
                    'walls',
                    'workspaceHeads'
                ] as const
            ).map((n) => records[n].find().sort({ _id: 1 }).toArray())
        );
    const project = (await records.projects.findOne({ devSeed: 1 }))!._id;
    const sample = [{ name: 'ticker', url: 'wss://example.invalid' }];
    await grantDevInputs(client, db, project, sample);
    await assert.rejects(
        grantDevInputs(client, db, project, [
            { name: 'other', url: 'wss://example.invalid' },
            { name: 'ticker', url: 'wss://changed.invalid' }
        ]),
        /Conflicting/
    );
    assert.equal(
        await records.config.countDocuments({ key: 'workspace-input.' + project + '.other' }),
        0
    );
    const before = await snapshot();
    assert.deepEqual(await seed(client, db, store, key), {
        users: 0,
        walls: 0,
        projects: 0,
        workspaces: 0
    });
    await grantDevInputs(client, db, project, sample);
    assert.deepEqual(await snapshot(), before);
    await records.config.updateOne(
        { key: 'workspace-input.' + project + '.ticker' },
        { $set: { value: false } }
    );
    await assert.rejects(grantDevInputs(client, db, project, sample), /revoked/);
    if (process.argv.includes('--imports'))
        for (const k of Object.keys(ports) as (keyof typeof ports)[]) {
            console.log(k, await seed(client, db, store, key, k));
        }
    console.log('Fresh setup, real Mongo transactions, Git heads and preservation passed');
} finally {
    await db.dropDatabase();
    await client.close();
}
