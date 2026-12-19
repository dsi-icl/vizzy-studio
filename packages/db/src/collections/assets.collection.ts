import '@tanstack/react-start/server-only';
import type { ClientSession, Collection, Db, Document, FindOptions, ObjectId } from 'mongodb';
import { ObjectId as OID } from 'mongodb';

import type { AssetDocument } from '../documents';
import { folderTree, moveFolderPath, removeFolderPath } from '../mediaFolders';
import type { ImageDeepZoomAsset } from '../schema';
import { type MigrationMap, type PublicDoc, toEpoch, BaseCollection } from './_base';

/**
 * A media library: a project's own uploads, or shared media (every public upload, whichever
 * project it came from). `id` keys its kept folders: the project id, or the shared library's id.
 */
export type MediaLibrary = { id: string; shared: boolean };

function uploadsOf(library: MediaLibrary) {
    return library.shared
        ? { public: true }
        : { projectId: new OID(library.id), public: { $ne: true } };
}

type AssetInsertData = Omit<AssetDocument, '_id' | 'id' | 'createdAt' | 'updatedAt' | '_version'>;

export class AssetsCollection extends BaseCollection<AssetDocument> {
    readonly collectionName = 'assets';
    readonly currentVersion = 1;

    protected readonly migrations: MigrationMap = {
        0: (doc) => ({
            ...doc,
            createdAt: toEpoch(doc.createdAt ?? Date.now()),
            ...(doc.updatedAt != null ? { updatedAt: toEpoch(doc.updatedAt) } : {}),
            ...(doc.deletedAt != null ? { deletedAt: toEpoch(doc.deletedAt) } : {})
        })
    };

    /** Kept folders, so a folder can exist before anything is in it. */
    private readonly folders: Collection<{ library: string; path: string }>;

    constructor(db: Db) {
        super(db.collection('assets'));
        this.folders = db.collection('mediaFolders');
    }

    async mediaIndexStatus(projectId: string) {
        const rows = await this.raw
            .aggregate<{ _id: string; count: number }>([
                {
                    $match: {
                        projectId: new OID(projectId),
                        hidden: { $ne: true },
                        public: { $ne: true },
                        deletedAt: null,
                        'mediaIndex.version': null
                    }
                },
                {
                    $group: {
                        _id: {
                            $switch: {
                                branches: [
                                    {
                                        case: {
                                            $or: [
                                                { $eq: ['$deepZoom.status', 'failed'] },
                                                { $eq: ['$mediaFailed', true] }
                                            ]
                                        },
                                        then: 'failed'
                                    },
                                    {
                                        case: {
                                            $or: [
                                                { $eq: ['$mediaProcessing', true] },
                                                {
                                                    $in: [
                                                        '$deepZoom.status',
                                                        ['queued', 'processing']
                                                    ]
                                                }
                                            ]
                                        },
                                        then: 'processing'
                                    },
                                    {
                                        case: { $gt: ['$mediaRetryAt', { $toLong: '$$NOW' }] },
                                        then: { $cond: ['$mediaIndexOwner', 'indexing', 'retry'] }
                                    }
                                ],
                                default: 'queued'
                            }
                        },
                        count: { $sum: 1 }
                    }
                }
            ])
            .toArray();
        const count = (name: string) => rows.find((r) => r._id === name)?.count ?? 0;
        return {
            processing: count('processing'),
            queued: count('queued'),
            indexing: count('indexing'),
            retry: count('retry'),
            failed: count('failed')
        };
    }

    async ensureMediaIndexQueue() {
        await this.raw.createIndex({ url: 1 });
        await this.raw.createIndex({ previewUrl: 1 });
        await this.raw.createIndex({ 'mediaIndex.version': 1, mediaRetryAt: 1, _id: -1 });
    }
    async claimMediaIndex(token: string, id?: string) {
        const doc = await this.raw.findOneAndUpdate(
            {
                ...(id ? { _id: new OID(id) } : {}),
                'mediaIndex.version': null,
                mediaProcessing: { $ne: true },
                mediaFailed: { $ne: true },
                hidden: { $ne: true },
                public: { $ne: true },
                deletedAt: null,
                $and: [
                    { $or: [{ deepZoom: null }, { 'deepZoom.status': 'ready' }] },
                    { $or: [{ mediaRetryAt: null }, { mediaRetryAt: { $lte: Date.now() } }] }
                ]
            },
            { $set: { mediaIndexOwner: token, mediaRetryAt: Date.now() + 120000 } },
            { sort: { _id: -1 }, returnDocument: 'after' }
        );
        return doc ? this.expose(this.fromDB(doc)) : null;
    }
    async renewMediaIndex(id: string, token: string) {
        return (
            (
                await this.raw.updateOne(
                    { _id: new OID(id), mediaIndexOwner: token, deletedAt: null },
                    { $set: { mediaRetryAt: Date.now() + 120000 } }
                )
            ).matchedCount === 1
        );
    }
    async finishMediaIndex(id: string, token: string, mediaIndex?: AssetDocument['mediaIndex']) {
        return (
            (
                await this.raw.updateOne(
                    { _id: new OID(id), mediaIndexOwner: token, deletedAt: null },
                    mediaIndex
                        ? {
                              $set: { mediaIndex },
                              $unset: { mediaIndexOwner: '', mediaRetryAt: '' }
                          }
                        : {
                              $set: { mediaRetryAt: Date.now() + 300000 },
                              $unset: { mediaIndexOwner: '' }
                          }
                )
            ).matchedCount === 1
        );
    }
    /** Folders of a library with their ancestors. */
    async listFolders(library: MediaLibrary) {
        const [records, used] = await Promise.all([
            this.folders.find({ library: library.id }, { projection: { path: 1 } }).toArray(),
            this.raw.distinct('folder', {
                ...uploadsOf(library),
                hidden: { $ne: true },
                deletedAt: { $exists: false }
            })
        ]);
        return folderTree([...records.map((r) => r.path), ...(used as string[])]);
    }

    /** Keep an empty folder. Creating one that exists changes nothing. */
    async createFolder(library: MediaLibrary, path: string) {
        await this.folders.updateOne(
            { library: library.id, path },
            { $set: { library: library.id, path } },
            { upsert: true }
        );
    }

    /** Put uploads in `folder` (`''` for Unfiled). Returns how many were moved. */
    async moveToFolder(ids: string[], library: MediaLibrary, folder: string) {
        const result = await this.raw.updateMany(
            {
                _id: { $in: ids.map((id) => new OID(id)) },
                ...uploadsOf(library),
                deletedAt: { $exists: false },
                hidden: { $ne: true }
            },
            folder
                ? { $set: { folder, updatedAt: Date.now() } }
                : { $unset: { folder: '' }, $set: { updatedAt: Date.now() } }
        );
        return result.matchedCount;
    }

    /** Rename or move folder `from` to path `to`, with everything inside it. */
    async moveFolder(library: MediaLibrary, from: string, to: string) {
        await this.rewriteFolders(library, from, (path) => moveFolderPath(path, from, to));
        await this.createFolder(library, to);
    }

    /** Remove a folder: its uploads and folders move up to its parent. */
    async removeFolder(library: MediaLibrary, path: string) {
        await this.rewriteFolders(library, path, (p) => removeFolderPath(p, path));
    }

    /** Rewrite the folder paths of uploads (Trash included) and kept folders inside `folder`. */
    private async rewriteFolders(
        library: MediaLibrary,
        folder: string,
        rewrite: (path: string) => string
    ) {
        const below = { $regex: '^' + folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/' };
        const now = Date.now();
        const uploads = await this.raw
            .find(
                { ...uploadsOf(library), $or: [{ folder }, { folder: below }] },
                { projection: { folder: 1 } }
            )
            .toArray();
        if (uploads.length)
            await this.raw.bulkWrite(
                uploads.map((doc) => {
                    const next = rewrite(doc.folder as string);
                    return {
                        updateOne: {
                            filter: { _id: doc._id, folder: doc.folder },
                            update: next
                                ? { $set: { folder: next, updatedAt: now } }
                                : { $unset: { folder: '' }, $set: { updatedAt: now } }
                        }
                    };
                })
            );
        const records = await this.folders
            .find({ library: library.id, $or: [{ path: folder }, { path: below }] })
            .toArray();
        if (!records.length) return;
        await this.folders.deleteMany({ _id: { $in: records.map((r) => r._id) } });
        for (const path of new Set(records.map((r) => rewrite(r.path)).filter(Boolean)))
            await this.createFolder(library, path);
    }

    /** Only the transactional tiled-upload path supplies a deterministic id. */
    async insertDeepZoomUpload(id: string, data: AssetInsertData, session: ClientSession) {
        const now = Date.now();
        const doc = {
            _id: new OID(id),
            ...this.toRaw(data),
            deepZoomJobId: id,
            createdAt: now,
            updatedAt: now,
            _version: this.currentVersion
        };
        await this.raw.insertOne(doc, { session });
        return this.expose(this.fromDB(doc));
    }

    async findDeepZoomUpload(id: string, session?: ClientSession) {
        const record = await this.raw.findOne(
            { _id: new OID(id), deepZoomJobId: id, deepZoom: { $exists: true } },
            { session }
        );
        return record ? this.expose(this.fromDB(record)) : null;
    }

    /** The caller fences this update with the matching job lease in the same transaction. */
    async updateDeepZoomJob(
        id: string,
        deepZoom: ImageDeepZoomAsset,
        fields: { previewUrl?: string; blurhash?: string },
        session: ClientSession
    ) {
        const result = await this.raw.updateOne(
            {
                _id: new OID(id),
                deepZoomJobId: id,
                deletedAt: { $exists: false },
                'deepZoom.status': { $ne: 'ready' }
            },
            { $set: { deepZoom, ...fields, updatedAt: Date.now() } },
            { session }
        );
        return result.matchedCount === 1;
    }

    protected fromDB(doc: Document): AssetDocument {
        const { mediaIndexOwner: _owner, mediaRetryAt: _retry, ...fields } = doc;
        const base = super.fromDB(fields) as unknown as AssetDocument & { projectId: unknown };
        return {
            ...base,
            projectId: String(base.projectId)
        };
    }

    protected toRaw(data: AssetInsertData): Record<string, unknown> {
        return {
            ...data,
            projectId: new OID(data.projectId)
        };
    }

    async findByProject(
        projectId: string | ObjectId,
        includeDeleted = false,
        options?: FindOptions
    ): Promise<PublicDoc<AssetDocument>[]> {
        const filter: Record<string, unknown> = {
            projectId: new OID(projectId),
            hidden: { $ne: true }
        };
        if (!includeDeleted) filter.deletedAt = { $exists: false };
        return this.find(filter, options);
    }

    async findPublic(
        includeDeleted = false,
        options?: FindOptions
    ): Promise<PublicDoc<AssetDocument>[]> {
        const filter: Record<string, unknown> = { public: true, hidden: { $ne: true } };
        if (!includeDeleted) filter.deletedAt = { $exists: false };
        return this.find(filter, options);
    }

    async findByProjectOrPublicUrls(
        projectId: string | ObjectId,
        urls: string[],
        includeDeleted = false
    ): Promise<PublicDoc<AssetDocument>[]> {
        if (urls.length === 0) return [];
        const filter: Record<string, unknown> = {
            $and: [
                {
                    $or: [
                        { url: { $in: urls } },
                        { deepZoom: { $exists: true }, previewUrl: { $in: urls } }
                    ]
                }
            ],
            hidden: { $ne: true },
            $or: [{ projectId: new OID(projectId) }, { public: true }]
        };
        if (!includeDeleted) filter.deletedAt = { $exists: false };
        const records = await this.raw.find(filter).toArray();
        return records.map((r) => this.expose(this.fromDB(r)));
    }

    /**
     * Fetch blurhash and sizes metadata for a list of asset URLs.
     * Projection-only query — avoids loading full asset documents for hero image display.
     */
    async findBlurhashMetaByUrls(
        urls: string[]
    ): Promise<{ url: string; blurhash?: string | null; sizes?: number[] | null }[]> {
        if (urls.length === 0) return [];
        return this.raw
            .find<{ url: string; blurhash?: string | null; sizes?: number[] | null }>(
                { url: { $in: urls }, deletedAt: { $exists: false } },
                { projection: { url: 1, blurhash: 1, sizes: 1 } }
            )
            .toArray();
    }

    /**
     * Hard-delete an asset record by URL.
     * @deprecated Only for web-screenshot cleanup where a hidden placeholder record
     * must be fully removed. All other asset deletions must use `softDelete()`.
     */
    async hardDeleteByUrl(url: string): Promise<void> {
        await this.raw.deleteOne({ url });
    }
}
