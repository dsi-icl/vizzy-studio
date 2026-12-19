import { uploadCollections } from '@repo/db/project-library';
import { EVENTS, type Server, type DataStore } from '@tus/server';
import type { ClientSession, Db } from 'mongodb';

const deadline = () => new Date(Date.now() + 86400000);
type Owner = { projectId: string; userEmail: string };

// Admission is short-lived. An accepted transfer is scoped to one server-assigned
// Tus ID, with the original grant retained only as a digest for revocation.
export class UploadTransfers {
    private readonly collections;
    private indexes?: Promise<unknown>;
    constructor(db: Db) {
        this.collections = uploadCollections<{
            _id: string;
            complete?: boolean;
            metadata?: { grantDigest?: string };
            deleting?: boolean;
            expires: Date;
        }>(db);
    }
    async accept(id: string, grant: string, owner: Owner) {
        const { accepted, grants } = this.collections;
        await (this.indexes ??= Promise.all([
            accepted.createIndex({ expires: 1 }, { expireAfterSeconds: 0 }),
            accepted.createIndex({ grant: 1 })
        ]).catch((error) => {
            this.indexes = undefined;
            throw error;
        }));
        await accepted.insertOne({
            _id: id,
            grant,
            projectId: owner.projectId,
            userEmail: owner.userEmail,
            expires: deadline()
        });
        // Recheck after insertion. Revocation removes the grant first, so a
        // concurrent POST cannot leave a usable transfer behind.
        const active = await grants.findOne({
            _id: grant,
            expires: { $gt: new Date() },
            projectId: owner.projectId,
            userEmail: owner.userEmail
        });
        if (active) return true;
        await accepted.deleteOne({ _id: id, grant });
        return false;
    }
    async owner(grant: string) {
        const { grants, accepted } = this.collections;
        return (
            (await grants.findOne({ _id: grant })) ??
            accepted.findOne({ grant, expires: { $gt: new Date() } })
        );
    }
    async release(grant: string) {
        await this.collections.grants.deleteOne({ _id: grant });
    }
    async revoke(grant: string) {
        await this.release(grant);
        await this.collections.accepted.deleteMany({ grant });
        await this.collections.sessions.updateMany(
            { 'metadata.grantDigest': grant, complete: { $ne: true }, deleting: { $ne: true } },
            { $set: { deleting: true, expires: new Date() } }
        );
    }
    async touch(id: string, grant?: string) {
        const row = await this.collections.accepted.findOneAndUpdate(
            { _id: id, ...(grant === undefined ? {} : { grant }), expires: { $gt: new Date() } },
            { $max: { expires: deadline() } }
        );
        return row ? { projectId: row.projectId, userEmail: row.userEmail } : null;
    }
    // Write to the same document revocation deletes, in the asset insertion
    // transaction. A concurrent revoke either wins or follows the commit.
    async commit(id: string, grant: string, session: ClientSession) {
        const result = await this.collections.accepted.updateOne(
            { _id: id, grant, expires: { $gt: new Date() } },
            { $set: { committed: true } },
            { session }
        );
        if (!result.matchedCount) throw Error('Upload expired or cancelled');
    }
    /** The transfer's owner, when it may still receive bytes; refused otherwise. */
    async checkPatch(id: string, store: DataStore): Promise<Owner> {
        const accepted = await this.touch(id);
        if (accepted) return accepted;
        // Only pre-upgrade uploads may use a still-active grant directly.
        const saved = await store.getUpload(id);
        const digest = saved.metadata?.grantDigest;
        const grant =
            !saved.metadata?.acceptedTransfer && digest
                ? await this.collections.grants.findOne({
                      _id: digest,
                      expires: { $gt: new Date() }
                  })
                : null;
        if (!grant) throw { status_code: 410, body: 'Upload expired or cancelled' };
        return { projectId: grant.projectId, userEmail: grant.userEmail };
    }
    cleanupOnCompletion(server: Server) {
        const clear = (id: string) =>
            void this.finish(id).catch(() =>
                console.warn('Upload admission cleanup deferred to expiry')
            );
        server.on(EVENTS.POST_FINISH, (_req, _res, upload) => clear(upload.id));
        server.on(EVENTS.POST_TERMINATE, (_req, _res, id) => clear(id));
    }
    async finish(id: string) {
        await this.collections.accepted.deleteOne({ _id: id });
    }
}
