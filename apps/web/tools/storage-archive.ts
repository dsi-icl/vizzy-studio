/// <reference types="bun" />
// Offline, logical Vizzy export. All application writers must be stopped.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, open } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { AwsClient } from 'aws4fetch';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { BSON, MongoClient, type Db, type Document } from 'mongodb';

import { decryptValue, encryptValue } from '../../../packages/db/src/configEnvelope';
import { destinationKey, destinationId } from '../../../packages/db/src/storageDestination';
import { videoKey, assetKey, tileKey, createObjectStore } from '../src/lib/assetStorage';

type Env = Record<string, string | undefined>;
type Entry = {
    kind: 'collection' | 'object';
    name: string;
    hash: string;
    metadata?: string;
    count?: number;
};
const file = (dir: string, i: number) => join(dir, String(i) + '.bin');
async function checksum(source: AsyncIterable<Uint8Array>) {
    const hash = createHash('sha256');
    for await (const part of source) hash.update(part);
    return hash.digest('hex');
}
async function inventory(env: Env) {
    const store = createObjectStore(env);
    if (!store) throw Error('Supply shared S3 settings');
    const signer = new AwsClient({
        service: 's3',
        region: env.VIZZY_S3_REGION || 'us-east-1',
        accessKeyId: env.VIZZY_S3_ACCESS_KEY!,
        secretAccessKey: env.VIZZY_S3_SECRET_KEY!
    });
    const keys = new Map<string, string>();
    const parser = new XMLParser({
        parseTagValue: false,
        trimValues: false,
        processEntities: true,
        isArray: (name) => name === 'Contents'
    });
    const seen = new Set<string>();
    let token = '';
    do {
        if (seen.has(token)) throw Error('Repeated S3 page');
        seen.add(token);
        const url = new URL(store.namespace);
        url.searchParams.set('list-type', '2');
        if (token) url.searchParams.set('continuation-token', token);
        const result = await signer.fetch(url.href, { redirect: 'error' });
        if (!result.ok) throw Error('Cannot list bucket ' + result.status);
        const xml = await result.text();
        if (xml.includes('<!DOCTYPE') || XMLValidator.validate(xml) !== true)
            throw Error('Invalid bucket list');
        const page = parser.parse(xml).ListBucketResult;
        if (!['true', 'false'].includes(page?.IsTruncated)) throw Error('Incomplete bucket list');
        for (const row of page.Contents ?? []) {
            if (!row.Key || !row.ETag || keys.has(row.Key)) throw Error('Invalid S3 entry');
            keys.set(row.Key, JSON.stringify([row.ETag, row.Size, row.LastModified]));
        }
        token = page.IsTruncated === 'true' ? page.NextContinuationToken : '';
        if (page.IsTruncated === 'true' && !token) throw Error('Missing S3 page');
    } while (token);
    return { store, keys };
}
async function* body(stream: NonNullable<Response['body']>) {
    const reader = stream.getReader();
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            yield value;
        }
    } finally {
        await reader.cancel();
        reader.releaseLock();
    }
}
const collections = async (db: Db) =>
    (await db.listCollections({}, { nameOnly: false }).toArray()).filter(
        (c) => !c.name.startsWith('system.')
    );
export async function backup(db: Db, env: Env, dir: string) {
    const { store, keys } = await inventory(env);
    await mkdir(dir, { mode: 0o700 });
    const entries: Entry[] = [];
    const session = db.client.startSession({ snapshot: true });
    try {
        for (const c of await collections(db)) {
            if (c.type !== 'collection' || c.options?.capped || c.options?.timeseries)
                throw Error('Unsupported collection ' + c.name);
            // oxlint-disable-next-line repo/no-direct-db-collection -- Offline archive must enumerate the supplied database, independent of the active gateway.
            const collection = db.collection(c.name);
            const indexes = (await collection.listIndexes().toArray())
                .filter((idx) => idx.name !== '_id_')
                .map(({ v: _, ns: __, ...index }) => index);
            if (indexes.some((i) => i.key._fts))
                throw Error('Explicit text index restore required');
            const metadata = Buffer.from(
                BSON.serialize({ indexes, options: c.options ?? {} })
            ).toString('base64');
            const path = file(dir, entries.length);
            let count = 0;
            async function* docs() {
                for await (const doc of collection.find({}, { session, raw: true })) {
                    if (!Buffer.isBuffer(doc)) throw Error('Expected BSON');
                    count++;
                    yield doc;
                }
            }
            await pipeline(docs(), createWriteStream(path, { flags: 'wx', mode: 0o600 }));
            entries.push({
                kind: 'collection',
                name: c.name,
                metadata,
                count,
                hash: await checksum(createReadStream(path))
            });
        }
    } finally {
        await session.endSession();
    }
    for (const [name, tag] of keys) {
        const response = await store.read(name);
        // Filer GET and ListObjects may quote or compute multipart ETags differently.
        if (response.headers.get('content-length') !== JSON.parse(tag)[1])
            throw Error('Object length changed during backup');
        const path = file(dir, entries.length);
        await pipeline(body(response.body!), createWriteStream(path, { flags: 'wx', mode: 0o600 }));
        entries.push({ kind: 'object', name, hash: await checksum(createReadStream(path)) });
    }
    const after = (await inventory(env)).keys;
    if (after.size !== keys.size || [...keys].some(([k, v]) => after.get(k) !== v))
        throw Error('Bucket changed during backup');
    const manifest = JSON.stringify({ format: 1, entries });
    const hash = createHash('sha256').update(manifest).digest('hex');
    await writeFile(join(dir, 'manifest.json'), manifest, { flag: 'wx', mode: 0o600 });
    return hash;
}
async function* documents(path: string) {
    const handle = await open(path, 'r');
    try {
        const size = (await handle.stat()).size;
        let offset = 0;
        while (offset < size) {
            const length = Buffer.alloc(4);
            if ((await handle.read(length, 0, 4, offset)).bytesRead !== 4)
                throw Error('Truncated record');
            const n = length.readInt32LE();
            if (n < 5 || n > 16777216 || offset + n > size) throw Error('Invalid BSON length');
            const bytes = Buffer.alloc(n);
            let pos = 0;
            while (pos < n) {
                const r = await handle.read(bytes, pos, n - pos, offset + pos);
                if (!r.bytesRead) throw Error('Short read');
                pos += r.bytesRead;
            }
            offset += n;
            yield BSON.deserialize(bytes, { promoteValues: false });
        }
    } finally {
        await handle.close();
    }
}
export function checkArchiveCoverage(
    entries: Entry[],
    plan: {
        raw?: { file: string };
        files: [string, number][];
        pyramid?: { sourceId: string; levels: { columns: number; rows: number }[] };
    }
) {
    const keys = new Set(entries.filter((e) => e.kind === 'object').map((e) => e.name));
    function requireKey(key: string) {
        if (!keys.has(key)) throw Error('Archive missing ' + key);
    }
    if (plan.raw) requireKey(videoKey(plan.raw.file));
    for (const [file] of plan.files) requireKey(assetKey(file));
    const pyramid = plan.pyramid;
    pyramid?.levels.forEach(({ columns, rows }, z) => {
        for (let x = 0; x < columns; x++)
            for (let y = 0; y < rows; y++)
                requireKey(tileKey({ sourceId: pyramid.sourceId, z, x, y }));
    });
}
export async function verifyArchive(dir: string, expected: string) {
    const raw = await readFile(join(dir, 'manifest.json'));
    if (createHash('sha256').update(raw).digest('hex') !== expected)
        throw Error('Manifest checksum mismatch');
    const archive = JSON.parse(raw.toString());
    if (archive.format !== 1 || !Array.isArray(archive.entries)) throw Error('Invalid archive');
    const entries: Entry[] = archive.entries;
    for (const [i, e] of entries.entries()) {
        if (
            !['collection', 'object'].includes(e.kind) ||
            (await checksum(createReadStream(file(dir, i)))) !== e.hash
        )
            throw Error('Invalid archive file ' + i);
    }
    return entries;
}
export async function restore(db: Db, env: Env, dir: string, expected: string) {
    const entries = await verifyArchive(dir, expected);
    const config = entries.findIndex((e) => e.kind === 'collection' && e.name === 'config');
    if (config >= 0)
        for await (const item of documents(file(dir, config))) {
            if (item.encrypted) decryptValue(item.secret, env.SERVER_CONFIG_ENCRYPTION_KEY ?? '');
        }
    const { store, keys } = await inventory(env);
    if (keys.size || (await collections(db)).length) throw Error('Restore requires empty targets');
    for (const [i, e] of entries.entries()) {
        if (e.kind !== 'object') continue;
        await store.file(e.name, file(dir, i), undefined, true);
        if ((await checksum(body((await store.read(e.name)).body!))) !== e.hash)
            throw Error('Object verification failed');
    }
    for (const [i, e] of entries.entries()) {
        if (e.kind !== 'collection') continue;
        const { options, indexes } = BSON.deserialize(Buffer.from(e.metadata!, 'base64'));
        const collection = await db.createCollection(e.name, options);
        const batch: Document[] = [];
        for await (const doc of documents(file(dir, i))) {
            if (e.name === 'config' && doc.key === destinationKey)
                doc.value = destinationId(store.namespace);
            if (e.name === 'config' && doc.key === 'storage.s3') {
                const target = Object.fromEntries(
                    [
                        'VIZZY_S3_ENDPOINT',
                        'VIZZY_S3_BUCKET',
                        'VIZZY_S3_ACCESS_KEY',
                        'VIZZY_S3_SECRET_KEY',
                        'VIZZY_S3_REGION'
                    ].map((k) => [k, env[k]])
                );
                doc.secret = encryptValue(target, env.SERVER_CONFIG_ENCRYPTION_KEY ?? '');
            }
            batch.push(doc);
            if (batch.length >= 50)
                await collection.insertMany(batch.splice(0), { writeConcern: { w: 'majority' } });
        }
        if (batch.length) await collection.insertMany(batch, { writeConcern: { w: 'majority' } });
        if ((await collection.countDocuments()) !== e.count)
            throw Error('Collection count mismatch');
        if (indexes.length) await collection.createIndexes(indexes);
    }
    return entries.length;
}
if (import.meta.main) {
    const [action, path, digest] = process.argv.slice(2);
    const uri = process.env.SERVER_DATABASE_URL;
    if (
        !uri ||
        !path ||
        !['backup', 'restore'].includes(action) ||
        process.env.VIZZY_WRITERS_STOPPED !== 'yes'
    )
        throw Error(
            'Stop writers, set VIZZY_WRITERS_STOPPED=yes and pass backup DIRECTORY or restore DIRECTORY DIGEST'
        );
    const client = await MongoClient.connect(uri);
    try {
        const db = client.db();
        if (['admin', 'config', 'local', 'test'].includes(db.databaseName))
            throw Error('Specify a dedicated Vizzy database');
        console.log(
            action,
            action === 'backup'
                ? await backup(db, process.env, path)
                : await restore(db, process.env, path, digest)
        );
    } finally {
        await client.close();
    }
}
