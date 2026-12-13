import '@tanstack/react-start/server-only';
import type { Binary, Db } from 'mongodb';
import { ObjectId as OID } from 'mongodb';

import type { YDocDocument } from '../documents';
import { type MigrationMap, type PublicDoc, toEpoch, BaseCollection } from './_base';

export class YDocsCollection extends BaseCollection<YDocDocument> {
    readonly collectionName = 'ydocs';
    readonly currentVersion = 1;

    protected readonly migrations: MigrationMap = {
        0: (doc) => ({
            ...doc,
            createdAt: toEpoch(doc.createdAt ?? Date.now()),
            updatedAt: toEpoch(doc.updatedAt ?? Date.now())
        })
    };

    constructor(db: Db) {
        super(db.collection('ydocs'));
    }

    /** Ensure the unique index on `scope`. Call once at startup. */
    async ensureScopeIndex(): Promise<void> {
        await this.raw.createIndex({ scope: 1 }, { unique: true, name: 'scope_unique' });
    }

    async findByScope(scope: string): Promise<PublicDoc<YDocDocument> | null> {
        return this.findOne({ scope });
    }

    /**
     * Fetch only the `data` binary for a given scope.
     * Uses a projection to avoid transferring the rest of the document.
     */
    async findDataByScope(scope: string): Promise<Binary | null> {
        const doc = await this.raw.findOne({ scope }, { projection: { data: 1 } });
        return doc ? (doc.data as Binary) : null;
    }

    // First opener wins seeding. Independently seeding the same Lexical text on
    // two gateways produces distinct CRDT operations and duplicates the content.
    async seed(scope: string, data: Binary) {
        const now = Date.now();
        try {
            await this.raw.updateOne(
                { scope },
                {
                    $setOnInsert: {
                        _id: new OID(),
                        scope,
                        data,
                        revision: 1,
                        createdAt: now,
                        updatedAt: now,
                        _version: this.currentVersion
                    }
                },
                { upsert: true, writeConcern: { w: 'majority' } }
            );
        } catch (error) {
            if ((error as { code?: number }).code !== 11000) throw error;
        }
        return this.snapshot(scope);
    }

    async snapshot(scope: string, known?: { id: string; revision: number }) {
        const row = await this.raw.findOne(
            {
                scope,
                ...(known ? { $nor: [{ _id: new OID(known.id), revision: known.revision }] } : {})
            },
            { projection: { revision: 1, data: 1 }, readConcern: { level: 'majority' } }
        );
        return row
            ? {
                  id: row._id.toHexString(),
                  revision: Number(row.revision ?? 0),
                  data: row.data as Binary
              }
            : null;
    }

    async replaceSnapshot(id: string, revision: number, data: Binary) {
        const result = await this.raw.updateOne(
            {
                _id: new OID(id),
                ...(revision
                    ? { revision }
                    : { $or: [{ revision: 0 }, { revision: { $exists: false } }] })
            },
            {
                $set: { data, updatedAt: Date.now(), _version: this.currentVersion },
                $inc: { revision: 1 }
            },
            { writeConcern: { w: 'majority' } }
        );
        return result.matchedCount === 1;
    }

    /** Delete a ydoc by scope string (used when the associated layer is removed). */
    async deleteByScope(scope: string): Promise<void> {
        await this.raw.deleteOne({ scope });
    }
}
