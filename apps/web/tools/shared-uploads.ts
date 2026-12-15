/// <reference types="bun" />
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { uploadCollections } from '@repo/db/project-library';
import { Upload, Server } from '@tus/server';
import { MongoClient } from 'mongodb';

import { objectStore } from '../src/lib/assetStorage';
import { SharedUploads } from '../src/lib/sharedUploads';
import { resumeKey } from '../src/lib/tusClient';
const inMemory = process.argv.includes('--memory');
const uri = new URL(process.env.VIZZY_TEST_MONGO!);
if (
    uri.hostname !== '127.0.0.1' ||
    (!inMemory && new URL(process.env.VIZZY_S3_ENDPOINT!).hostname !== '127.0.0.1')
)
    throw Error('Use isolated loopback test services');
uri.pathname = '/vizzy_uploads_' + randomUUID().replaceAll('-', '');
const mongo = new MongoClient(uri.href);
const db = mongo.db();
const objects = new Map<string, Blob>();
const store = inMemory
    ? {
          namespace: 'test',
          async put(k: string, v: Blob) {
              assert(!objects.has(k));
              objects.set(k, v);
          },
          async remove(k: string) {
              objects.delete(k);
          },
          async read(k: string) {
              return new Response(objects.get(k));
          },
          async size(k: string) {
              return objects.get(k)?.size ?? null;
          }
      }
    : objectStore()!;
const temp = await mkdtemp(join(tmpdir(), 'vizzy-upload-'));
const dest = join(temp, 'result');
const sessions = uploadCollections<{
    _id: string;
    expires: Date;
    retryAfter?: Date;
    pending: string[];
    parts: { name: string }[];
}>(db).sessions;
const gateway = () => {
    const datastore = new SharedUploads(db, store);
    const server = new Server({
        path: '/files',
        datastore,
        generateUrl: (_, { id }) => '/files/' + id,
        onUploadFinish: async (_, upload) => {
            await datastore.materialize(upload.id, dest);
            await datastore.finish(upload.id);
            return {};
        }
    });
    return (
        path: string,
        method: string,
        headers: Record<string, string> = {},
        body?: Uint8Array<ArrayBuffer>
    ) =>
        server.handleWeb(
            new Request('http://localhost' + path, {
                method,
                headers: { 'Tus-Resumable': '1.0.0', ...headers },
                body
            })
        );
};
try {
    const a = gateway(),
        b = gateway();
    const first = new Uint8Array(5 * 1024 * 1024).fill(7);
    const create = await a('/files', 'POST', { 'Upload-Length': String(first.length + 3) });
    assert.equal(create.status, 201);
    const path = create.headers.get('location')!;
    const patch = { 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': '0' };
    const race = await Promise.all([
        a(path, 'PATCH', patch, first),
        b(path, 'PATCH', patch, first)
    ]);
    assert.deepEqual(
        race.map((r) => r.status).sort((a, b) => a - b),
        [204, 409]
    );
    const fresh = gateway();
    const head = await fresh(path, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('upload-offset'), String(first.length));
    const end = await fresh(
        path,
        'PATCH',
        { ...patch, 'Upload-Offset': String(first.length) },
        new Uint8Array([9, 8, 7])
    );
    assert.equal(end.status, 204);
    assert.deepEqual(await readFile(dest), Buffer.concat([first, Buffer.from([9, 8, 7])]));
    const abandoned = await a('/files', 'POST', { 'Upload-Length': '12' });
    assert.equal(
        (await b(abandoned.headers.get('location')!, 'PATCH', patch, new Uint8Array([4]))).status,
        204
    );
    assert.equal(await new SharedUploads(db, store).deleteExpired(), 0);
    const key = await resumeKey(new Blob([first]), 'scope');
    assert.notEqual(key, await resumeKey(new Blob([first]), 'other'));
    assert.notEqual(key, await resumeKey(new Blob([first, new Uint8Array([0])]), 'scope'));
    const source = new SharedUploads(db, store);
    const survivor = new SharedUploads(db, store);
    const id = randomUUID();
    await source.create(
        new Upload({
            id,
            size: 4,
            offset: 0,
            metadata: { resumeIdentity: key, grantDigest: 'expired' }
        })
    );
    await source.write(Readable.from([Buffer.from('ab')]), id, 0);
    assert.equal(await survivor.resume('unrelated', 'new'), null);
    assert.equal(await survivor.resume(key, 'new'), id);
    assert.equal((await survivor.getUpload(id)).metadata?.grantDigest, 'new');
    await survivor.write(Readable.from([Buffer.from('cd')]), id, 2);
    assert.equal(await source.resume(key, 'new'), false);
    await sessions.updateOne({ _id: id }, { $set: { retryAfter: new Date(0) } });
    assert.equal(await source.resume(key, 'new'), id);
    assert.equal((await source.getUpload(id)).offset, 2);
    await source.write(Readable.from([Buffer.from('cd')]), id, 2);
    await source.materialize(id, dest + '.recovered');
    assert.equal(await readFile(dest + '.recovered', 'utf8'), 'abcd');
    await source.finish(id);
    assert.equal(await survivor.resume(key, 'new'), null);
    const rows = await sessions.find({}).toArray();
    await sessions.updateMany({}, { $set: { expires: new Date(0) } });
    assert.equal(await new SharedUploads(db, store).deleteExpired(), 3);
    for (const row of rows)
        for (const name of [...row.pending, ...row.parts.map((p: { name: string }) => p.name)])
            assert.equal(await store.size('upload-parts/' + name), null);
    console.log(
        'PASS concurrent writers, independent gateway resume, exact assembly and staging cleanup'
    );
} finally {
    await sessions.updateMany({}, { $set: { expires: new Date(0) } });
    await new SharedUploads(db, store).deleteExpired();
    await db.dropDatabase();
    await mongo.close();
    await rm(temp, { recursive: true, force: true });
}
