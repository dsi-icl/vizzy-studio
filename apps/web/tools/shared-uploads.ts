/// <reference types="bun" />
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { uploadCollections } from '@repo/db/project-library';
import { FileStore } from '@tus/file-store';
import { Upload, Server } from '@tus/server';
import { MongoClient } from 'mongodb';

import { objectStore } from '../src/lib/assetStorage';
import { SharedUploads } from '../src/lib/sharedUploads';
import { resumeKey } from '../src/lib/tusClient';
import { UploadTransfers } from '../src/lib/uploadTransfers';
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
const { grants, accepted } = uploadCollections(db);
const owner = { userEmail: 'test@example.test', projectId: randomUUID() };
const grant = randomUUID();
const controller = new UploadTransfers(db);
const gateway = (local = false) => {
    const transfers = new UploadTransfers(db);
    const datastore = local
        ? new FileStore({ directory: join(temp, 'files') })
        : new SharedUploads(db, store);
    const server = new Server({
        path: '/files',
        datastore,
        generateUrl: (_, { id }) => '/files/' + id,
        onIncomingRequest: async (req, id) => {
            if (req.method === 'PATCH') await transfers.checkPatch(id, datastore);
        },
        onUploadCreate: async (_, upload) => {
            if (!(await transfers.accept(upload.id, grant, owner)))
                throw { status_code: 401, body: 'expired' };
            return { metadata: { acceptedTransfer: '1', grantDigest: grant } };
        },
        onUploadFinish: async (_, upload) => {
            assert.deepEqual(
                await transfers.touch(upload.id, upload.metadata?.grantDigest ?? ''),
                owner
            );
            if (datastore instanceof SharedUploads) await datastore.materialize(upload.id, dest);
            await mongo.withSession((session) =>
                session.withTransaction(async () => {
                    await transfers.commit(upload.id, grant, session);
                    await db
                        .collection('testAssets')
                        .insertOne({ transfer: upload.id }, { session });
                })
            );
            if (datastore instanceof SharedUploads) await datastore.finish(upload.id);
            return {};
        }
    });
    transfers.cleanupOnCompletion(server);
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
    await grants.insertOne({ _id: grant, ...owner, expires: new Date(Date.now() + 900000) });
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
    await rm(dest);
    const link = await a('/files', 'POST', { 'Upload-Length': '4' });
    const url = link.headers.get('location')!;
    const transfer = url.split('/').pop()!;
    const second = await b('/files', 'POST', { 'Upload-Length': '4' });
    const secondPath = second.headers.get('location')!;
    assert.equal((await a(url, 'PATCH', patch, new Uint8Array([1, 2]))).status, 204);
    await grants.updateOne({ _id: grant }, { $set: { expires: new Date(0) } });
    assert.equal((await b('/files', 'POST', { 'Upload-Length': '4' })).status, 401);
    // Simulate TTL collection and ordinary dialog cleanup.
    await controller.release(grant);
    assert.equal((await controller.owner(grant))?.userEmail, owner.userEmail);
    assert.equal(await controller.touch(transfer, 'different grant'), null);
    assert.equal((await b(secondPath, 'DELETE')).status, 204);
    assert.deepEqual(await controller.touch(transfer, grant), owner);
    assert.equal(
        (await gateway()(url, 'PATCH', { ...patch, 'Upload-Offset': '2' }, new Uint8Array([3, 4])))
            .status,
        204
    );
    assert.deepEqual([...(await readFile(dest))], [1, 2, 3, 4]);
    await grants.insertOne({ _id: grant, ...owner, expires: new Date(Date.now() + 900000) });
    const start = async () => {
        const response = await a('/files', 'POST', { 'Upload-Length': '4' });
        assert.equal(response.status, 201);
        return response.headers.get('location')!;
    };
    const resumable = await start();
    const resumeId = resumable.split('/').pop()!;
    await db
        .collection<{ _id: string }>('sharedUploads')
        .updateOne({ _id: resumeId }, { $set: { 'metadata.resumeIdentity': key } });
    assert.equal(await survivor.resume(key, 'fresh'), resumeId);
    assert.equal((await survivor.getUpload(resumeId)).metadata?.grantDigest, grant);
    const local = gateway(true);
    const localStart = async () =>
        (await local('/files', 'POST', { 'Upload-Length': '4' })).headers.get('location')!;
    const localAccepted = await localStart(),
        localRevoked = await localStart();
    const inactive = await start();
    await accepted.updateOne(
        { _id: inactive.split('/').pop()! },
        { $set: { expires: new Date(0) } }
    );
    assert.equal((await b(inactive, 'PATCH', patch, new Uint8Array([1]))).status, 410);
    const denied = await start();
    const deniedId = denied.split('/').pop()!;
    await controller.release(grant);
    assert.equal(
        (await local(localAccepted, 'PATCH', patch, new Uint8Array([1, 2, 3, 4]))).status,
        204
    );
    assert.ok(await controller.touch(deniedId, grant));
    let revoked = false;
    await assert.rejects(
        mongo.withSession((session) =>
            session.withTransaction(async () => {
                await db.collection('testAssets').insertOne({ transfer: deniedId }, { session });
                // Revoke from a different client operation after this transaction
                // has a snapshot. A retry must observe the revocation.
                if (!revoked) {
                    assert.ok(await accepted.findOne({ _id: deniedId }, { session }));
                    await controller.revoke(grant);
                    revoked = true;
                }
                await controller.commit(deniedId, grant, session);
            })
        ),
        /expired or cancelled/
    );
    assert.ok(revoked);
    assert.equal((await local(localRevoked, 'PATCH', patch, new Uint8Array([1]))).status, 410);
    console.log('PASS local file transfers after link release and explicit revocation');
    assert.equal(await survivor.resume(key, 'fresh'), null);

    assert.equal(await db.collection('testAssets').countDocuments({ transfer: deniedId }), 0);
    assert.equal(await db.collection('testAssets').countDocuments({ transfer }), 1);
    assert.equal(await controller.touch(deniedId, grant), null);
    assert.equal(await controller.owner(grant), null);
    assert.ok([404, 410].includes((await b(denied, 'PATCH', patch, new Uint8Array([1]))).status));
    assert.equal(await controller.accept(randomUUID(), grant, owner), false);
    console.log('PASS expiry, link release, cancellation, revocation and cross-gateway completion');
} finally {
    await sessions.updateMany({}, { $set: { expires: new Date(0) } });
    await new SharedUploads(db, store).deleteExpired();
    await db.dropDatabase();
    await mongo.close();
    await rm(temp, { recursive: true, force: true });
}
