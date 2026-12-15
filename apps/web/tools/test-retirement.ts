import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { retentionCollections, workspaceCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId } from 'mongodb';

import { assetKey, assetReader, objectStore, type ObjectStore } from '../src/lib/assetStorage';
import { inspectRetirement, retireUpload, restoreUpload } from '../src/server/assetRetention';
import type { WorkspaceDocuments } from '../src/server/collections';
import { digest, repository } from '../src/server/workspace/store';

const uri = new URL(process.env.VIZZY_TEST_MONGO ?? '');
if (uri.protocol !== 'mongodb:' || !['localhost', '127.0.0.1'].includes(uri.hostname))
    throw Error('Use local Mongo');
const client = await MongoClient.connect(uri.href);
const db = client.db('retire_test_' + randomUUID().replaceAll('-', ''));
const rows = retentionCollections(db);
const ws = workspaceCollections<WorkspaceDocuments>(db);
const directory = await mkdtemp(join(tmpdir(), 'retire-test-'));
async function verify(store: ObjectStore | null) {
    if (store && !['localhost', '127.0.0.1'].includes(new URL(store.namespace).hostname))
        throw Error('Use local S3');
    const project = new ObjectId().toString(),
        _id = new ObjectId(),
        id = _id.toString();
    const repo = repository(ws, store, project);
    const stem = randomUUID().replaceAll('-', '');
    const url = stem + '.mp4',
        poster = stem + '.jpg',
        variant = stem + '_640.webp';
    const bytes = Buffer.from('data');
    const part = (file: string) => ({
        file,
        info: { size: bytes.length },
        hashes: [digest(bytes)]
    });
    const snapshot = { id, original: part(url), poster: part(poster), variants: [part(variant)] };
    const version = digest(JSON.stringify(snapshot));
    const keys: string[] = [];
    async function put(data: object) {
        const index = await repo.put(Buffer.from(JSON.stringify(data)));
        keys.push('workspaces/' + project + '/objects/' + index);
        return index;
    }
    const location = { directory, store };
    const inspect = () => inspectRetirement(db, location, id);
    const write = async (name: string, value: string) => {
        if (store) await store.put(assetKey(name), new Blob([value]));
        else await writeFile(join(directory, name), value);
    };
    try {
        const index = await put({ ...snapshot, version });
        for (const name of [url, poster, variant]) {
            keys.push(assetKey(name));
            await write(name, 'data');
        }
        await rows.assets.insertOne({
            _id,
            projectId: project,
            url,
            previewUrl: poster,
            sizes: [640],
            mediaIndex: { index, version }
        });
        await assert.rejects(inspect, /soft-deleted/);
        await rows.assets.updateOne({ _id }, { $set: { deletedAt: Date.now() } });
        const fresh = await inspect();
        assert.ok(fresh.blocked.includes('30 day retention period'));
        await assert.rejects(retireUpload(db, location, id, fresh.token, 'tester'), /Blocked/);
        await restoreUpload(db, location, id, fresh.token, 'tester');
        assert.equal((await rows.assets.findOne({ _id }))?.deletedAt, undefined);
        await rows.assets.updateOne({ _id }, { $set: { deletedAt: Date.now() - 31 * 86400000 } });
        await rows.imageText.insertOne({ _id, text: 'fixture' });
        const plan = await inspect();
        assert.deepEqual(plan.blocked, []);
        await assert.rejects(retireUpload(db, location, id, 'wrong', 'tester'), /unconfirmed/);
        await rows.settings.insertOne({
            _id,
            scope: 'workspace',
            projectId: project + ':branch',
            value: { library: { logo: id } }
        });
        await rows.commits.insertOne({ _id, content: { slides: [{ url }] } });
        assert.deepEqual((await inspect()).blocked.sort(), ['commits', 'config']);
        await assert.rejects(retireUpload(db, location, id, plan.token, 'tester'), /Blocked/);
        await rows.settings.deleteOne({ _id });
        await rows.commits.deleteOne({ _id });
        await rows.assets.insertOne({ url: poster });
        assert.ok((await inspect()).blocked.includes('assets'));
        await rows.assets.deleteOne({ url: poster });
        const source = await put({ reference: id });
        await ws.heads.insertOne({
            _id: project,
            version: 1,
            dirty: true,
            pack: '',
            commit: '',
            files: [
                { path: 'draft.json', hash: source, size: JSON.stringify({ reference: id }).length }
            ]
        });
        assert.ok((await inspect()).blocked.includes('workspace source'));
        await ws.heads.deleteOne({ _id: project });
        const artifact = await put({ programs: [], media: { logo: { id, index, version } } });
        await ws.releases.insertOne({
            _id: id,
            project,
            artifact
        } as WorkspaceDocuments['releases']);
        assert.deepEqual((await inspect()).blocked, ['published release']);
        await ws.releases.updateOne({ _id: id }, { $set: { artifact: '0'.repeat(64) } });
        await assert.rejects(inspect);
        await ws.releases.deleteOne({ _id: id });
        await write(poster, 'oops');
        await assert.rejects(inspect, /hash mismatch/);
        await write(poster, 'data');
        if (store) {
            const broken = {
                ...store,
                remove: async (key: string) => {
                    if (key === assetKey(variant)) throw Error('interrupted');
                    await store.remove(key);
                }
            };
            await assert.rejects(
                retireUpload(db, { directory, store: broken }, id, plan.token, 'tester'),
                /interrupted/
            );
            assert.equal((await rows.receipts.findOne({ _id }))?.status, 'pending');
            assert.equal(await store.size(assetKey(url)), null);
            await assert.rejects(
                restoreUpload(db, location, id, plan.token, 'tester'),
                /already started/
            );
        }
        await retireUpload(db, location, id, plan.token, 'tester');
        assert.equal(await rows.imageText.findOne({ _id }), null);
        assert.equal(await rows.assets.findOne({ _id }), null);
        assert.equal((await rows.receipts.findOne({ _id }))?.status, 'completed');
        for (const name of [url, poster, variant])
            assert.equal(await assetReader(directory, store).size(name), null);
        assert.ok(await repo.read(index));
        console.log(store ? 'S3' : 'local', 'retirement passed');
    } finally {
        if (store) for (const key of keys) await store.remove(key);
    }
}
try {
    await verify(null);
    const store = objectStore();
    if (store) await verify(store);
} finally {
    await db.dropDatabase();
    await client.close();
    await rm(directory, { recursive: true, force: true });
}
