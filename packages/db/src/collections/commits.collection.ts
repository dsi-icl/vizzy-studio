import '@tanstack/react-start/server-only';
import type { Db, Document, FindOptions, ObjectId } from 'mongodb';
import { ObjectId as OID } from 'mongodb';

import type { CommitDocument } from '../documents';
import { type MigrationMap, type PublicDoc, toEpoch, BaseCollection } from './_base';
import { migrateCommitV3ToV4 } from './backgroundMigrations';
import { migrateCommitV2ToV3 } from './stageMigrations';

export type CanvasCheckpoint = { slideId: string; fingerprint: string; update: string };
type CommitInsertData = Omit<CommitDocument, '_id' | 'id' | 'createdAt' | 'updatedAt' | '_version'>;

export class SlideRevisionConflict extends Error {
    constructor() {
        super('Working copy changed during save. Retry the save.');
    }
}

export class CommitsCollection extends BaseCollection<CommitDocument> {
    readonly collectionName = 'commits';
    readonly currentVersion = 4;

    protected readonly migrations: MigrationMap = {
        0: (doc) => ({
            ...doc,
            createdAt: toEpoch(doc.createdAt ?? Date.now()),
            ...(doc.updatedAt != null ? { updatedAt: toEpoch(doc.updatedAt) } : {})
        }),
        1: (doc) => doc,
        2: migrateCommitV2ToV3,
        3: migrateCommitV3ToV4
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
        // Canvas bytes are private to mutable-head persistence. Never expose to clients or forks.
        Reflect.deleteProperty(base, 'canvasCheckpoints');
        if (!base.workspaceBranch) Reflect.deleteProperty(base, 'workspaceBranch');
        Reflect.deleteProperty(base, 'releaseArtifact');
        Reflect.deleteProperty(base, 'canvasIndex');
        Reflect.deleteProperty(base, 'canvasHistory');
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

    // Public playback needs only media-bearing fields from an immutable snapshot.
    async publishedMedia(project: string, commit: string, stage: string) {
        if (!OID.isValid(project) || !OID.isValid(commit)) return null;
        const row = await this.raw.findOne(
            {
                _id: new OID(commit),
                projectId: new OID(project),
                isMutableHead: { $ne: true }
            },
            {
                projection: {
                    stageId: 1,
                    'content.slides.layers.type': 1,
                    'content.slides.layers.url': 1,
                    'content.slides.layers.stillImage': 1,
                    'content.slides.layers.deepZoom.assetId': 1,
                    'content.slides.layers.deepZoom.previewUrl': 1
                }
            }
        );
        // Legacy snapshots use the same default as migrateCommitV2ToV3.
        if (!row || (row.stageId ?? 'main') !== stage) return null;
        return row.content?.slides ?? null;
    }

    // Read only publication seals. Full revisions can include large canvas histories.
    async releaseSeals(project: string, commits: string[]) {
        const ids = commits.filter((id) => OID.isValid(id)).map((id) => new OID(id));
        if (!ids.length) return new Map<string, string | null>();
        const rows = await this.raw
            .find<{ _id: ObjectId; releaseArtifact?: string }>(
                { projectId: new OID(project), _id: { $in: ids } },
                { projection: { releaseArtifact: 1 } }
            )
            .toArray();
        return new Map(rows.map((row) => [row._id.toHexString(), row.releaseArtifact ?? null]));
    }

    // Called on each live program and asset request. Never read the canvas checkpoints here.
    async liveSource(project: string, commit: string) {
        if (!OID.isValid(commit) || !OID.isValid(project)) return null;
        const doc = await this.raw.findOne<{ workspaceBranch?: string }>(
            { _id: new OID(commit), projectId: new OID(project), isMutableHead: true },
            { projection: { workspaceBranch: 1 } }
        );
        return doc ? { branch: doc.workspaceBranch || undefined } : null;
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
            isMutableHead: true,
            ...(expected
                ? { contentRevision: expected }
                : { $or: [{ contentRevision: 0 }, { contentRevision: { $exists: false } }] })
        };
    }

    // A saved revision can be sealed as canvas-only OR paired with one immutable artifact.
    async sealRelease(
        id: string,
        artifact: string | null,
        session?: import('mongodb').ClientSession
    ) {
        const key = artifact ?? 'canvas';
        const result = await this.raw.updateOne(
            {
                _id: new OID(id),
                isMutableHead: { $ne: true },
                isAutoSave: { $ne: true },
                $or: [{ releaseArtifact: { $exists: false } }, { releaseArtifact: key }]
            },
            { $set: { releaseArtifact: key } },
            session ? { session } : { writeConcern: { w: 'majority' } }
        );
        if (!result.matchedCount)
            throw Error('Revision already sealed for a different release. Save a new revision.');
    }
    async canvasRevisions(ids: string[]) {
        const rows = await this.raw
            .find(
                { _id: { $in: ids.map((id) => new OID(id)) }, isMutableHead: true },
                { projection: { contentRevision: 1 } }
            )
            .toArray();
        return new Map(rows.map((row) => [String(row._id), Number(row.contentRevision ?? 0)]));
    }
    // A compact motion address is assigned once per working slide, even across gateways.
    async reserveLayerAddress(commit: string, slide: string, address: number, request: string) {
        if (
            !Number.isInteger(address) ||
            address < 1 ||
            address > 65535 ||
            !request ||
            request.length > 128
        )
            return false;
        const addresses = this.database.collection<{ _id: string; request: string }>(
            'canvasAddresses'
        );
        const id = JSON.stringify([commit, slide, address]);
        try {
            const row = await addresses.findOneAndUpdate(
                { _id: id },
                { $setOnInsert: { request } },
                { upsert: true, returnDocument: 'after', writeConcern: { w: 'majority' } }
            );
            return row?.request === request;
        } catch (error) {
            if ((error as { code?: number }).code === 11000) return false;
            throw error;
        }
    }
    async readCanvasHead(id: string) {
        const row = await this.raw.findOne({ _id: new OID(id) });
        if (!row) return null;
        // Slides whose background moved out of their layers (decision 88) reseed their canvas.
        const current =
            ((row._version as number | undefined) ?? 0) < 4 ? migrateCommitV3ToV4(row) : row;
        const checkpoints: CanvasCheckpoint[] = current.canvasCheckpoints ?? [];
        const indexUpdate: string | undefined = row.canvasIndex;
        return {
            ...this.expose(this.fromDB(row)),
            checkpoints,
            indexUpdate,
            history: row.canvasHistory as string | undefined
        };
    }
    async saveHeadSnapshot(
        commitId: string,
        expected: number,
        snapshot: CommitInsertData,
        canvasCheckpoints?: CanvasCheckpoint[],
        snapshotId?: string
    ) {
        const now = Date.now();
        const row = {
            ...this.toRaw(snapshot),
            _id: new OID(snapshotId),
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
                                ...(canvasCheckpoints ? { canvasCheckpoints } : {}),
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
        message?: string,
        canvasCheckpoints?: CanvasCheckpoint[],
        canvasIndex?: string,
        canvasHistory?: string
    ): Promise<void> {
        const result = await this.raw.updateOne(
            this.head(id, expected),
            {
                $set: {
                    'content.slides': slides,
                    ...(canvasIndex ? { canvasIndex } : {}),
                    ...(canvasHistory !== undefined ? { canvasHistory } : {}),
                    ...(canvasCheckpoints ? { canvasCheckpoints } : {}),
                    contentRevision: expected + 1,
                    updatedAt: Date.now(),
                    _version: this.currentVersion,
                    ...(message !== undefined ? { message } : {})
                }
            },
            { writeConcern: { w: 'majority' } }
        );
        if (!result.matchedCount) throw new SlideRevisionConflict();
    }
}
