/// <reference types="bun" />
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { retentionCollections, workspaceCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId } from 'mongodb';
import sharp from 'sharp';

import {
    videoKey,
    assetKey,
    tileKey,
    assetReader,
    objectStore,
    type ObjectStore
} from '../src/lib/assetStorage';
import {
    indexDeletedUpload,
    retirementInventory,
    inspectRetirement,
    retireUpload,
    restoreUpload
} from '../src/server/assetRetention';
import type { WorkspaceDocuments } from '../src/server/collections';
import { digest, repository } from '../src/server/workspace/store';
import { checkArchiveCoverage } from './storage-archive';
const archivePlan = {
    files: [['test.bin', 2] as [string, number]],
    pyramid: { sourceId: 'img_123_v1', levels: [{ columns: 1, rows: 1 }] }
};
const original = { kind: 'object' as const, name: 'assets/test.bin', hash: 'test' };
assert.throws(() => checkArchiveCoverage([], archivePlan), /Archive missing assets/);
assert.throws(() => checkArchiveCoverage([original], archivePlan), /Archive missing tiles/);
checkArchiveCoverage([original, { ...original, name: 'tiles/img_123_v1/0/0/0.webp' }], archivePlan);
assert.throws(
    () => checkArchiveCoverage([original], { files: [], raw: { file: 'sample_raw.mp4' } }),
    /Archive missing video-inputs/
);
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
        const legacyId = new ObjectId();
        const legacyUrl = randomUUID().replaceAll('-', '') + '.bin';
        const legacy = legacyId.toString();
        await rows.assets.insertOne({
            _id: legacyId,
            projectId: project,
            url: legacyUrl,
            name: 'archive',
            deletedAt: 123
        });
        await assert.rejects(indexDeletedUpload(db, location, legacy, 'tester'));
        keys.push(assetKey(legacyUrl));
        await write(legacyUrl, 'data');
        const indexed = await indexDeletedUpload(db, location, legacy, 'tester');
        keys.push('workspaces/' + project + '/objects/' + indexed);
        await assert.rejects(indexDeletedUpload(db, location, legacy, 'tester'));
        const check = await inspectRetirement(db, location, legacy);
        assert.equal(check.deletedAt, 123);
        await retireUpload(db, location, legacy, check.token, 'tester');
        const index = await put({ ...snapshot, version });
        for (const name of [url, poster, variant]) {
            keys.push(assetKey(name));
            await write(name, 'data');
        }
        const raw = stem + '_raw.webm';
        if (store) {
            keys.push(videoKey(raw));
            await store.put(videoKey(raw), new Blob(['data']));
        } else {
            await mkdir(join(directory, '.video-inputs'), { recursive: true });
            await writeFile(join(directory, '.video-inputs', raw), 'data');
        }
        await rows.assets.insertOne({
            _id,
            projectId: project,
            videoOriginal: { file: raw, bytes: 4 },
            url,
            previewUrl: poster,
            sizes: [640],
            mediaIndex: { index, version }
        });
        await assert.rejects(inspect, /soft-deleted/);
        await rows.assets.updateOne({ _id }, { $set: { deletedAt: Date.now() } });
        const fresh = await inspect();
        assert.ok(fresh.blocked.includes('30 day retention period'));
        const inventory = async () => {
            for await (const row of retirementInventory(db, location))
                if (row.id === id) return row;
            throw Error('Missing tombstone');
        };
        assert.equal((await inventory()).status, 'retained');
        await assert.rejects(retireUpload(db, location, id, fresh.token, 'tester'), /Blocked/);
        await restoreUpload(db, location, id, fresh.token, 'tester');
        assert.equal((await rows.assets.findOne({ _id }))?.deletedAt, undefined);
        await rows.assets.updateOne({ _id }, { $set: { deletedAt: Date.now() - 31 * 86400000 } });
        await rows.imageText.insertOne({ _id, text: 'fixture' });
        const plan = await inspect();
        assert.deepEqual(plan.blocked, []);
        assert.equal((await inventory()).status, 'review');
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
        assert.equal((await inventory()).status, 'blocked');
        await rows.assets.updateOne({ _id }, { $set: { projectId: new ObjectId(project) } });
        assert.deepEqual((await inspect()).blocked, ['published release']);
        await assert.rejects(retireUpload(db, location, id, plan.token, 'tester'), /Blocked/);
        const snapshotId = new ObjectId();
        await rows.commits.insertOne({
            _id: snapshotId,
            projectId: new ObjectId(project),
            releaseArtifact: artifact
        });
        await ws.releases.deleteOne({ _id: id });
        assert.deepEqual((await inspect()).blocked, ['published release']);
        await rows.commits.deleteOne({ _id: snapshotId });
        await ws.releases.insertOne({
            _id: id,
            project,
            artifact
        } as WorkspaceDocuments['releases']);
        await ws.releases.updateOne({ _id: id }, { $set: { artifact: '0'.repeat(64) } });
        await assert.rejects(inspect);
        await ws.releases.deleteOne({ _id: id });
        await write(poster, 'oops');
        await assert.rejects(inspect, /hash mismatch/);
        assert.equal((await inventory()).status, 'inspection-failed');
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
        if (store) assert.equal(await store.size(videoKey(raw)), null);
        else
            await assert.rejects(readFile(join(directory, '.video-inputs', raw)), {
                code: 'ENOENT'
            });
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
    const { vectorTile } = await import('../src/server/tileArchive');
    const file = join(directory, 'vector.mbtiles');
    const archive = new Database(file, { create: true });
    const compressed = gzipSync('compressed tile');
    archive.run(
        'CREATE TABLE tiles (zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB)'
    );
    const insert = archive.query('INSERT INTO tiles VALUES(1,0,?,?)');
    insert.run(0, compressed);
    insert.run(1, Buffer.from('plain tile'));
    archive.close();
    const plain = vectorTile(file, 1, 0, 0);
    assert.equal(await plain.text(), 'plain tile');
    assert.equal(plain.headers.get('content-encoding'), null);
    const encoded = vectorTile(file, 1, 0, 1);
    assert.equal(encoded.headers.get('content-encoding'), 'gzip');
    assert.deepEqual(Buffer.from(await encoded.arrayBuffer()), compressed);
    assert.equal(vectorTile(file, 1, 1, 0).status, 204);
    console.log('Local vector tiles passed');
    await verify(null);
    await tiled(null);
    const store = objectStore();
    if (store) {
        await verify(store);
        await tiled(store);
    }
} finally {
    await db.dropDatabase();
    await client.close();
    await rm(directory, { recursive: true, force: true });
}
async function tiled(store: ObjectStore | null) {
    const { readArchiveTile } = await import('../src/server/tileArchive');
    const { indexUpload } = await import('../src/server/workspace/library');
    const projectId = new ObjectId().toString(),
        _id = new ObjectId(),
        id = _id.toString();
    const sourceId = 'img_' + id + '_v1',
        url = randomUUID().replaceAll('-', '') + '.png',
        previewUrl = sourceId + '.webp';
    const source = join(directory, url),
        config = join(directory, 'request.json');
    const original = await sharp({
        create: { width: 1100, height: 700, channels: 3, background: '#ce7630' }
    })
        .png()
        .toBuffer();
    await writeFile(source, original);
    await writeFile(
        config,
        JSON.stringify({ source, dataDir: directory, sourceId, maxPixels: 2000000 })
    );
    const output = execFileSync(
        'node',
        [join(import.meta.dir, '../src/lib/jobs/imageTileWorker.mjs'), config],
        { encoding: 'utf8' }
    );
    const manifest = JSON.parse(output.trim().split('\n').at(-1)!);
    const preview = await readFile(manifest.preview);
    await writeFile(join(directory, previewUrl), preview);
    const deepZoom = {
        schemaVersion: 1 as const,
        width: 1100,
        height: 700,
        status: 'ready' as const,
        tiles: { sourceId, tileSize: 512 as const, maxZoom: 2, format: 'webp' as const }
    };
    const row = {
        id,
        projectId,
        name: 'pyramid',
        url,
        previewUrl,
        deepZoom,
        deepZoomJobId: id,
        createdBy: 'test',
        createdAt: 1,
        size: original.length
    };
    const location = { directory, dataDir: directory, store };
    const keys: string[] = [];
    const dir = join(directory, 'image-tiles');
    const read = (z: number, x: number, y: number) =>
        readArchiveTile(dir, { sourceId, z, x, y }, AbortSignal.timeout(5000));
    try {
        for (const [name, bytes] of [
            [url, original],
            [previewUrl, preview]
        ] as const) {
            keys.push(assetKey(name));
            await store?.put(assetKey(name), new Blob([new Uint8Array(bytes)]));
        }
        const tiles: string[] = [];
        for (const [z, cols, rows] of [
            [0, 1, 1],
            [1, 2, 1],
            [2, 3, 2]
        ] as const) {
            for (let x = 0; x < cols; x++)
                for (let y = 0; y < rows; y++) {
                    const key = tileKey({ sourceId, z, x, y });
                    const data = await read(z, x, y);
                    assert.equal((await sharp(data).metadata()).width, 512);
                    tiles.push(key);
                    keys.push(key);
                    await store?.put(key, new Blob([data], { type: 'image/webp' }));
                }
        }
        assert.equal(manifest.tileCount, tiles.length);
        await assert.rejects(read(2, 0, 2));
        const snapshot = await indexUpload(row, assetReader(directory, store));
        const repo = repository(ws, store, projectId);
        const index = await repo.put(Buffer.from(JSON.stringify(snapshot)));
        keys.push('workspaces/' + projectId + '/objects/' + index);
        await rows.assets.insertOne({
            ...row,
            _id,
            mediaIndex: { index, version: snapshot.version },
            deletedAt: Date.now() - 31 * 86400000
        });
        const inspect = () => inspectRetirement(db, location, id);
        const plan = await inspect();
        assert.equal(plan.pyramid?.count, tiles.length);
        await rows.assets.updateOne(
            { _id },
            { $set: { 'deepZoom.tiles.sourceId': 'img_' + id + '_v2' } }
        );
        await assert.rejects(inspect, /changed tile source/);
        await rows.assets.updateOne({ _id }, { $set: { 'deepZoom.tiles.sourceId': sourceId } });
        const other = tileKey({ sourceId: 'img_' + id + '_v2', z: 0, x: 0, y: 0 });
        if (store) {
            keys.push(other);
            await store.put(other, new Blob(['another version']));
            await store.remove(tiles[0]);
            await assert.rejects(inspect, /Missing or invalid tile/);
            await store.put(
                tiles[0],
                new Blob([new Uint8Array(await read(0, 0, 0))], { type: 'image/webp' })
            );
        }
        await rows.commits.insertOne({ _id, content: { slides: [{ tiles: { sourceId } }] } });
        await assert.rejects(retireUpload(db, location, id, plan.token, 'tester'), /Blocked/);
        await rows.commits.deleteOne({ _id });
        if (store) {
            const broken = {
                ...store,
                remove: async (key: string) => {
                    if (key === tiles[1]) throw Error('interrupted pyramid');
                    await store.remove(key);
                }
            };
            await assert.rejects(
                retireUpload(db, { ...location, store: broken }, id, plan.token, 'tester'),
                /interrupted pyramid/
            );
        }
        await retireUpload(db, location, id, plan.token, 'tester');
        if (store) {
            for (const key of tiles) assert.equal(await store.size(key), null);
            assert.equal(await store.size(other), 15);
        } else {
            await assert.rejects(readFile(manifest.output), { code: 'ENOENT' });
            await assert.rejects(readFile(manifest.preview), { code: 'ENOENT' });
        }
        assert.equal(await assetReader(directory, store).size(previewUrl), null);
        assert.equal(await assetReader(directory, store).size(url), null);
        console.log(store ? 'S3' : 'local', tiles.length, 'generated tiles verified and retired');
    } finally {
        if (store) for (const key of keys) await store.remove(key);
    }
}
