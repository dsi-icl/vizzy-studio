import { randomUUID } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import type { Readable } from 'node:stream';

import { uploadCollections } from '@repo/db/project-library';
import { DataStore, Upload, ERRORS } from '@tus/server';
import type { Db } from 'mongodb';

import type { ObjectStore } from './assetStorage';
import { UploadTransfers } from './uploadTransfers';

type Part = { name: string; bytes: number };
type Session = {
    _id: string;
    namespace: string;
    size: number;
    offset: number;
    metadata: Upload['metadata'];
    created: string;
    expires: Date;
    parts: Part[];
    pending: string[];
    deleting?: boolean;
    complete?: boolean;
    retryAfter?: Date;
};
type Bucket = Pick<ObjectStore, 'namespace' | 'put' | 'read' | 'remove'>;
const expiry = () => new Date(Date.now() + 86400000);
const chunk = 5 * 1024 * 1024;
const key = (name: string) => 'upload-parts/' + name;

/** An immutable object per part, with exactly one accepted chain of offsets.
 * Pending keys are recorded before PUT so an interrupted writer is collectable.
 * Garbage collection only touches the temporary prefix. */
export class SharedUploads extends DataStore {
    private sessions;
    private store;
    private transfers;
    constructor(db: Db, store: Bucket) {
        super();
        this.extensions = ['creation', 'creation-with-upload', 'termination'];
        this.transfers = new UploadTransfers(db);
        this.store = store;
        this.sessions = uploadCollections<Session>(db).sessions;
    }
    private filter(id: string) {
        return {
            _id: id,
            namespace: this.store.namespace,
            deleting: { $ne: true },
            expires: { $gt: new Date() }
        };
    }

    async resume(identity: string, grant: string) {
        const base = {
            namespace: this.store.namespace,
            'metadata.resumeIdentity': identity,
            complete: { $ne: true },
            deleting: { $ne: true },
            expires: { $gt: new Date() }
        };
        const row = await this.sessions.findOne(base, { sort: { created: -1 } });
        if (!row) return null;
        const last = row.parts.at(-1);
        const rewind = row.offset === row.size;
        // A final PATCH can die after persisting all the bytes. Replay only its
        // last part, once the finaliser has stopped renewing its reservation.
        if (rewind && (!last || !row.retryAfter || row.retryAfter > new Date())) return false;
        // A fresh link proves the same owner is resuming. Keep the original
        // acceptance so revocation remains effective across gateway changes.
        if (
            row.metadata?.acceptedTransfer &&
            !(await this.transfers.touch(row._id, row.metadata.grantDigest ?? ''))
        ) {
            await this.sessions.updateOne(
                { ...base, _id: row._id },
                { $set: { deleting: true, expires: new Date() } }
            );
            return null;
        }
        const result = await this.sessions.updateOne(
            {
                ...base,
                _id: row._id,
                offset: row.offset,
                ...(rewind ? { retryAfter: row.retryAfter } : {})
            },
            {
                $set: {
                    ...(row.metadata?.acceptedTransfer ? {} : { 'metadata.grantDigest': grant }),
                    expires: expiry()
                },
                ...(rewind && last
                    ? {
                          $pop: { parts: 1 as const },
                          $inc: { offset: -last.bytes },
                          $push: { pending: last.name },
                          $unset: { retryAfter: '' as const }
                      }
                    : {})
            }
        );
        return result.matchedCount ? row._id : false;
    }
    async renew(id: string) {
        return (
            (
                await this.sessions.updateOne(
                    {
                        ...this.filter(id),
                        complete: { $ne: true },
                        $expr: { $eq: ['$offset', '$size'] }
                    },
                    { $set: { retryAfter: new Date(Date.now() + 120000) } }
                )
            ).matchedCount === 1
        );
    }
    override async create(upload: Upload) {
        if (!upload.size) throw ERRORS.ERR_SIZE_EXCEEDED;
        const created = new Date().toISOString();
        await this.sessions.insertOne({
            _id: upload.id,
            namespace: this.store.namespace,
            size: upload.size,
            offset: 0,
            created,
            expires: expiry(),
            metadata: upload.metadata,
            parts: [],
            pending: []
        });
        return upload;
    }
    override async getUpload(id: string) {
        const row = await this.sessions.findOne(this.filter(id));
        if (!row) throw ERRORS.FILE_NOT_FOUND;
        if (row.offset === row.size && !row.complete)
            throw { status_code: 503, body: 'Upload finalization pending' };
        return new Upload({
            id,
            offset: row.offset,
            size: row.size,
            creation_date: row.created,
            metadata: row.metadata ?? undefined
        });
    }
    override async write(stream: Readable, id: string, offset: number) {
        const source = await this.getUpload(id);
        if (source.offset !== offset || offset >= source.size!) throw ERRORS.INVALID_OFFSET;
        const buffer = Buffer.allocUnsafe(chunk);
        let used = 0;
        const flush = async () => {
            const name = randomUUID();
            const filter = {
                ...this.filter(id),
                offset,
                'parts.4095': { $exists: false },
                'pending.4095': { $exists: false }
            };
            if (offset + used > source.size!) throw ERRORS.ERR_SIZE_EXCEEDED;
            const locked = await this.sessions.updateOne(filter, {
                $push: { pending: name },
                $set: { expires: expiry() }
            });
            if (!locked.matchedCount) throw ERRORS.INVALID_OFFSET;
            await this.store.put(
                key(name),
                new Blob([new Uint8Array(buffer.subarray(0, used))]),
                undefined,
                true
            );
            const accepted = await this.sessions.updateOne(filter, {
                $push: { parts: { name, bytes: used } },
                $pull: { pending: name },
                $inc: { offset: used },
                $set: {
                    expires: expiry(),
                    ...(offset + used === source.size
                        ? { retryAfter: new Date(Date.now() + 120000) }
                        : {})
                }
            });
            if (!accepted.matchedCount) throw ERRORS.INVALID_OFFSET;
            offset += used;
            used = 0;
        };
        for await (const part of stream) {
            const input = Buffer.from(part);
            for (let at = 0; at < input.length;) {
                const count = Math.min(chunk - used, input.length - at);
                input.copy(buffer, used, at, at + count);
                at += count;
                used += count;
                if (used === chunk) await flush();
            }
        }
        if (used) await flush();
        return offset;
    }
    async materialize(id: string, path: string) {
        const row = await this.sessions.findOne(this.filter(id));
        if (!row || row.offset !== row.size || row.complete) throw ERRORS.INVALID_OFFSET;
        const output = await open(path, 'wx');
        try {
            let total = 0;
            for (const part of row.parts) {
                const data = Buffer.from(
                    await (await this.store.read(key(part.name))).arrayBuffer()
                );
                if (data.length !== part.bytes) throw Error('Incomplete upload part');
                await output.writeFile(data);
                total += data.length;
            }
            if (total !== row.size) throw Error('Incomplete upload');
        } catch (error) {
            await output.close();
            await unlink(path).catch(() => {});
            throw error;
        }
        await output.close();
    }
    async finish(id: string) {
        await this.sessions.updateOne(this.filter(id), {
            $set: { complete: true, expires: new Date(Date.now() + 60000) },
            $unset: { metadata: '' }
        });
    }
    override async remove(id: string) {
        const result = await this.sessions.updateOne(this.filter(id), {
            $set: { deleting: true, expires: new Date() }
        });
        if (!result.matchedCount) throw ERRORS.FILE_NOT_FOUND;
    }
    override async deleteExpired() {
        await this.sessions.createIndex({ namespace: 1, expires: 1 });
        let count = 0;
        const due = { namespace: this.store.namespace, expires: { $lte: new Date() } };
        for await (const item of this.sessions.find(due, { projection: { _id: 1 }, limit: 20 })) {
            const row = await this.sessions.findOneAndUpdate(
                { ...due, _id: item._id },
                { $set: { deleting: true, expires: new Date(Date.now() + 600000) } },
                { returnDocument: 'after' }
            );
            if (!row) continue;
            for (const name of [...row.parts.map((p) => p.name), ...row.pending])
                await this.store.remove(key(name));
            await this.sessions.deleteOne({ _id: row._id, deleting: true });
            count++;
        }
        return count;
    }
}
