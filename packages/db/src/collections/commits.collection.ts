import '@tanstack/react-start/server-only';
import type { Db, Document, FindOptions, ObjectId } from 'mongodb';
import { ObjectId as OID } from 'mongodb';

import type { CommitDocument } from '../documents';
import { type MigrationMap, type PublicDoc, toEpoch, BaseCollection } from './_base';
import { migrateCommitV2ToV3 } from './stageMigrations';

type CommitInsertData = Omit<CommitDocument, '_id' | 'id' | 'createdAt' | 'updatedAt' | '_version'>;

export class CommitsCollection extends BaseCollection<CommitDocument> {
    readonly collectionName = 'commits';
    readonly currentVersion = 3;

    protected readonly migrations: MigrationMap = {
        0: (doc) => ({
            ...doc,
            createdAt: toEpoch(doc.createdAt ?? Date.now()),
            ...(doc.updatedAt != null ? { updatedAt: toEpoch(doc.updatedAt) } : {})
        }),
        1: (doc) => doc,
        2: migrateCommitV2ToV3
    };

    constructor(private readonly database: Db) {
        super(database.collection('commits'));
    }

    protected fromDB(doc: Document): CommitDocument {
        const base = super.fromDB(doc) as unknown as CommitDocument & {
            projectId: unknown;
            parentId: unknown;
            authorEmail: unknown;
        };
        const rawAuthorEmail =
            typeof base.authorEmail === 'string' && base.authorEmail.trim().length > 0
                ? base.authorEmail.trim()
                : null;
        return {
            ...base,
            projectId: String(base.projectId),
            parentId: base.parentId ? String(base.parentId) : null,
            authorEmail: rawAuthorEmail
        };
    }

    protected toRaw(data: CommitInsertData): Record<string, unknown> {
        const authorEmail =
            typeof data.authorEmail === 'string'
                ? data.authorEmail.trim()
                : (data.authorEmail ?? null);
        return {
            ...data,
            projectId: new OID(data.projectId),
            parentId: data.parentId ? new OID(data.parentId) : null,
            authorEmail: authorEmail && authorEmail.length > 0 ? authorEmail : null
        };
    }

    async findByProject(
        projectId: string | ObjectId,
        options?: FindOptions
    ): Promise<PublicDoc<CommitDocument>[]> {
        return this.find({ projectId: new OID(projectId) }, options);
    }

    async findByProjectStage(
        projectId: string | ObjectId,
        stageId: string,
        options?: FindOptions
    ): Promise<PublicDoc<CommitDocument>[]> {
        const stageFilter =
            stageId === 'main'
                ? { $or: [{ stageId }, { stageId: { $exists: false } }] }
                : { stageId };
        return this.find({ projectId: new OID(projectId), ...stageFilter }, options);
    }

    async findMutableHead(
        projectId: string | ObjectId,
        stageId: string
    ): Promise<PublicDoc<CommitDocument> | null> {
        const stageFilter =
            stageId === 'main'
                ? { $or: [{ stageId }, { stageId: { $exists: false } }] }
                : { stageId };
        return this.findOne({
            projectId: new OID(projectId),
            isMutableHead: true,
            ...stageFilter
        });
    }

    // Include legacy HEADs with no revision on their first conditional write.
    private head(id: string | ObjectId, expected: number) {
        return {
            _id: new OID(id),
            ...(expected
                ? { contentRevision: expected }
                : { $or: [{ contentRevision: 0 }, { contentRevision: { $exists: false } }] })
        };
    }

    async saveHeadSnapshot(commitId: string, expected: number, snapshot: CommitInsertData) {
        const now = Date.now();
        const row = {
            ...this.toRaw(snapshot),
            _id: new OID(),
            _version: this.currentVersion,
            createdAt: now,
            updatedAt: now
        };
        await this.database.client.withSession((session) =>
            session.withTransaction(
                async () => {
                    await this.raw.insertOne(row, { session });
                    const result = await this.raw.updateOne(
                        this.head(commitId, expected),
                        {
                            $set: {
                                parentId: row._id,
                                'content.slides': snapshot.content.slides,
                                contentRevision: expected + 1,
                                updatedAt: now,
                                _version: this.currentVersion
                            }
                        },
                        { session }
                    );
                    if (!result.matchedCount)
                        throw Error('Working copy changed during save. Retry the save.');
                },
                { writeConcern: { w: 'majority' } }
            )
        );
        return row._id.toHexString();
    }

    async updateSlides(
        id: string | ObjectId,
        slides: CommitDocument['content']['slides'],
        expected: number,
        message?: string
    ): Promise<void> {
        const result = await this.raw.updateOne(
            this.head(id, expected),
            {
                $set: {
                    'content.slides': slides,
                    contentRevision: expected + 1,
                    updatedAt: Date.now(),
                    _version: this.currentVersion,
                    ...(message !== undefined ? { message } : {})
                }
            },
            { writeConcern: { w: 'majority' } }
        );
        if (!result.matchedCount) throw Error('Working copy changed during save. Retry the save.');
    }
}
