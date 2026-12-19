import '@tanstack/react-start/server-only';
import { ObjectId, type ClientSession, type Db, type Document } from 'mongodb';

import type { SignageSlideshowDocument } from '../documents';
import { BaseCollection, type MigrationMap, type PublicDoc, toEpoch } from './_base';

export interface Playback {
    config: number;
    /** The entry on screen, so a save can find it again wherever it moved (GAL-69). */
    entryId: string | null;
    index: number;
    phase: 'display' | 'gap';
    current: { projectId: string; commitId: string; slideId: string } | null;
    deadline: Date;
}
export interface Planner {
    owner: string;
    epoch: number;
    until: Date;
    now: Date;
    playback?: Playback;
}

export class SignageSlideshowsCollection extends BaseCollection<SignageSlideshowDocument> {
    readonly collectionName = 'signageSlideshows';
    readonly currentVersion = 1;

    protected readonly migrations: MigrationMap = {
        0: (doc) => ({
            ...doc,
            createdAt: toEpoch(doc.createdAt ?? Date.now()),
            updatedAt: toEpoch(doc.updatedAt ?? Date.now())
        })
    };

    constructor(db: Db) {
        super(db.collection('signageSlideshows'));
    }

    async ensureIndexes(): Promise<void> {
        await this.raw.createIndex(
            { targetWallIds: 1 },
            {
                unique: true,
                name: 'enabled_target_wall_unique',
                partialFilterExpression: {
                    enabled: true,
                    deletedAt: null
                }
            }
        );
    }

    protected fromDB(doc: Document): SignageSlideshowDocument {
        const { planner: _planner, ...publicFields } = doc;
        const base = super.fromDB(publicFields) as SignageSlideshowDocument;
        return {
            ...base,
            collaborators: Array.isArray(base.collaborators) ? base.collaborators : [],
            entries: Array.isArray(base.entries) ? base.entries : [],
            targetWallIds: Array.isArray(base.targetWallIds) ? base.targetWallIds : []
        };
    }

    /**
     * Write a loop edit only if the loop is still at the version the editor holds (`updatedAt`).
     * The new version is always later, so two writes in one millisecond stay distinct. Returns
     * null when the loop changed or is gone.
     */
    async updateIfUnchanged(
        id: string,
        expectedUpdatedAt: number,
        $set: Partial<
            Omit<SignageSlideshowDocument, '_id' | '_version' | 'createdAt' | 'updatedAt'>
        >
    ): Promise<PublicDoc<SignageSlideshowDocument> | null> {
        const result = await this.raw.findOneAndUpdate(
            { _id: new ObjectId(id), updatedAt: expectedUpdatedAt, deletedAt: null },
            {
                $set: {
                    ...$set,
                    updatedAt: Math.max(Date.now(), expectedUpdatedAt + 1),
                    _version: this.currentVersion
                }
            },
            { returnDocument: 'after' }
        );
        return result ? this.expose(this.fromDB(result)) : null;
    }

    // The lease lives on the configuration record so a disable or edit fences
    // in-flight transitions without relying on the delivery of notifications.
    async claimPlanner(id: string, owner: string, ttlMs: number) {
        const expired = { $lte: [{ $ifNull: ['$planner.until', new Date(0)] }, '$$NOW'] };
        const row = await this.raw.findOneAndUpdate(
            {
                _id: new ObjectId(id),
                enabled: true,
                deletedAt: null,
                $or: [{ 'planner.owner': owner }, { $expr: expired }]
            },
            [
                {
                    $set: {
                        'planner.owner': { $literal: owner },
                        'planner.now': '$$NOW',
                        'planner.until': { $add: ['$$NOW', ttlMs] },
                        'planner.epoch': {
                            $add: [{ $ifNull: ['$planner.epoch', 0] }, { $cond: [expired, 1, 0] }]
                        }
                    }
                }
            ],
            { returnDocument: 'after', projection: { planner: 1 }, writeConcern: { w: 'majority' } }
        );
        return (row?.planner as Planner | undefined) ?? null;
    }

    /** Hand back this owner's planner lease so that the next planner claims it at once. */
    async releasePlanner(id: string, owner: string) {
        await this.raw.updateOne(
            { _id: new ObjectId(id), 'planner.owner': owner },
            [{ $set: { 'planner.until': '$$NOW' } }],
            { writeConcern: { w: 'majority' } }
        );
    }

    async readPlanner(id: string) {
        const row = await this.raw.findOne(
            { _id: new ObjectId(id), $expr: { $gt: ['$planner.until', '$$NOW'] } },
            { projection: { planner: 1 } }
        );
        return (row?.planner as Planner | undefined) ?? null;
    }

    async publishPlanner(id: string, lease: Planner, playback: Playback, session: ClientSession) {
        const result = await this.raw.updateOne(
            {
                _id: new ObjectId(id),
                enabled: true,
                deletedAt: null,
                updatedAt: playback.config,
                'planner.owner': lease.owner,
                'planner.epoch': lease.epoch,
                $expr: { $gt: ['$planner.until', '$$NOW'] }
            },
            { $set: { 'planner.playback': playback }, $inc: { 'planner.publications': 1 } },
            { session }
        );
        return result.matchedCount === 1;
    }

    async findActive(): Promise<PublicDoc<SignageSlideshowDocument>[]> {
        return this.find({ enabled: true, deletedAt: null });
    }

    async findAccessible(
        email: string,
        hasGlobalAccess: boolean
    ): Promise<PublicDoc<SignageSlideshowDocument>[]> {
        return this.find(
            hasGlobalAccess
                ? { deletedAt: null }
                : {
                      deletedAt: null,
                      $or: [{ createdBy: email }, { 'collaborators.email': email }]
                  },
            { sort: { updatedAt: -1 } }
        );
    }

    async findEnabledByTargetWall(
        wallId: string
    ): Promise<PublicDoc<SignageSlideshowDocument> | null> {
        return this.findOne({
            enabled: true,
            deletedAt: null,
            targetWallIds: wallId
        });
    }
}
