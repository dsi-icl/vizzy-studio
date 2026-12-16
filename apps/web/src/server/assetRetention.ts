import { unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import type { AssetDocument } from '@repo/db/documents';
import {
    operationsCollections,
    retentionCollections,
    workspaceCollections
} from '@repo/db/project-library';
import { BSON, ObjectId, type Db } from 'mongodb';

import { assetKey, videoKey, assetReader, type ObjectStore } from '../lib/assetStorage';
import type { WorkspaceDocuments } from './collections';
import { pyramidPlan, maintainPyramid } from './tileRetention';
import { indexUpload } from './workspace/library';
import { digest, repository } from './workspace/store';

const grace = 30 * 86400000;
const hash = /^[a-f0-9]{64}$/;
type Location = { directory: string; dataDir?: string; store: ObjectStore | null };

// Walk tombstones serially. Inspection can read large builds, source files
// and entire media objects. Never turn a partial scan into permission to delete.
export async function* retirementInventory(db: Db, location: Location, after?: string) {
    if (after && !/^[a-f0-9]{24}$/.test(after)) throw Error('Expected an upload cursor');
    const rows = retentionCollections(db);
    const cursor = rows.assets
        .find(
            { deletedAt: { $gt: 0 }, ...(after ? { _id: { $gt: new ObjectId(after) } } : {}) },
            { projection: { _id: 1, deletedAt: 1 } }
        )
        .sort({ _id: 1 })
        .batchSize(10);
    for await (const row of cursor) {
        const id = String(row._id);
        const eligibleAt = Number(row.deletedAt) + grace;
        if (Number.isSafeInteger(eligibleAt) && eligibleAt > Date.now()) {
            yield { id, status: 'retained', eligibleAt };
            continue;
        }
        try {
            const plan = await inspectRetirement(db, location, id);
            yield {
                id,
                status: plan.blocked.length ? 'blocked' : 'review',
                blocked: plan.blocked,
                mediaBytes: plan.files.reduce(
                    (sum, [, bytes]) => sum + bytes,
                    plan.raw?.bytes ?? 0
                ),
                tiled: !!plan.pyramid
            };
        } catch {
            yield { id, status: 'inspection-failed' };
        }
    }
}

// Index only a known, finished legacy upload. Its tombstone never leaves Mongo.
export async function indexDeletedUpload(db: Db, location: Location, id: string, actor: string) {
    if (!/^[a-f0-9]{24}$/.test(id) || !actor.trim()) throw Error('Invalid indexing request');
    const rows = retentionCollections(db);
    const _id = new ObjectId(id);
    const asset = await rows.assets.findOne<AssetDocument & { mediaIndexOwner?: unknown }>({ _id });
    const stem = /^([a-f0-9]{32})[.][a-z0-9]+$/.exec(asset?.url ?? '')?.[1];
    if (
        !asset ||
        !stem ||
        !Number.isSafeInteger(asset.deletedAt) ||
        (asset.deletedAt ?? 0) <= 0 ||
        asset.mediaIndex ||
        asset.mediaIndexOwner ||
        asset.mediaProcessing ||
        asset.mediaFailed ||
        !asset.projectId ||
        asset.public ||
        asset.hidden ||
        (asset.previewUrl &&
            asset.previewUrl !== asset.url &&
            asset.previewUrl !== (asset.deepZoom ? 'img_' + id + '_v1.webp' : stem + '.jpg')) ||
        (await rows.receipts.findOne({ _id }))
    )
        throw Error('Requires an unindexed, deleted private upload');
    pyramidPlan(
        id,
        asset.deepZoomJobId,
        asset.deepZoom,
        asset.deepZoom,
        location.store,
        location.dataDir
    );
    const snapshot = await indexUpload(
        { ...asset, id, deletedAt: undefined },
        assetReader(location.directory, location.store)
    );
    const repo = repository(
        workspaceCollections<WorkspaceDocuments>(db),
        location.store,
        String(asset.projectId)
    );
    const index = await repo.put(Buffer.from(JSON.stringify(snapshot)));
    const result = await rows.assets.updateOne(
        {
            _id,
            deletedAt: asset.deletedAt,
            url: asset.url,
            projectId: asset.projectId,
            mediaIndex: null,
            mediaIndexOwner: null
        },
        {
            $set: {
                mediaIndex: { index, version: snapshot.version },
                retentionIndexedBy: actor,
                retentionIndexedAt: Date.now()
            }
        }
    );
    if (!result.modifiedCount) throw Error('Upload changed during indexing');
    return index;
}

// Run with gateways, jobs and other writers stopped. Database isolation alone
// cannot protect a concurrent publication while external storage is changing.
export async function inspectRetirement(db: Db, location: Location, id: string) {
    if (!/^[a-f0-9]{24}$/.test(id)) throw Error('Expected an upload ID');
    const _id = new ObjectId(id);
    const rows = retentionCollections(db);
    const asset = await rows.assets.findOne({ _id });
    if (!asset || !Number.isSafeInteger(asset.deletedAt) || asset.deletedAt <= 0)
        throw Error('Expected a soft-deleted upload');
    if (
        asset.public ||
        asset.hidden ||
        asset.mediaProcessing ||
        asset.mediaFailed ||
        asset.mediaIndexOwner ||
        !hash.test(asset.mediaIndex?.index) ||
        !hash.test(asset.mediaIndex?.version)
    )
        throw Error('Requires a finished, indexed project upload');
    const stem = /^([a-f0-9]{32})\.[a-z0-9]+$/.exec(asset.url)?.[1];
    if (!stem) throw Error('Unknown storage naming scheme');
    const workspace = workspaceCollections<WorkspaceDocuments>(db);
    // Assets and presentation commits can store BSON IDs. Workspace releases
    // use hex strings, so a raw ID lookup would miss protected builds.
    const project = String(asset.projectId);
    const repo = repository(workspace, location.store, project);
    const manifest = JSON.parse((await repo.read(asset.mediaIndex.index)).toString());
    const pyramid = pyramidPlan(
        id,
        asset.deepZoomJobId,
        asset.deepZoom,
        manifest.zoom,
        location.store,
        location.dataDir
    );
    const { version, ...snapshot } = manifest;
    if (
        manifest.id !== id ||
        version !== asset.mediaIndex.version ||
        digest(JSON.stringify(snapshot)) !== version ||
        manifest.original.file !== asset.url ||
        (manifest.poster?.file ?? null) !==
            (asset.previewUrl === asset.url ? null : (asset.previewUrl ?? null)) ||
        (pyramid
            ? manifest.poster?.file !== pyramid.sourceId + '.webp' || manifest.variants.length !== 0
            : manifest.poster && manifest.poster.file !== stem + '.jpg')
    )
        throw Error('Inconsistent upload manifest');
    const files = new Map<string, number>();
    for (const part of [
        manifest.original,
        ...manifest.variants,
        ...(manifest.poster ? [manifest.poster] : [])
    ]) {
        if (
            part.file !== asset.url &&
            part.file !== manifest.poster?.file &&
            !new RegExp('^' + stem + '_[1-9][0-9]*[.]webp$').test(part.file)
        )
            throw Error('Unexpected derivative');
        if (!Number.isSafeInteger(part.info.size) || part.info.size <= 0)
            throw Error('Invalid file size');
        files.set(part.file, part.info.size);
    }
    for (const width of asset.sizes ?? []) {
        if (asset.url.endsWith('.webp') && width === manifest.original.info.width) continue;
        if (!files.has(stem + '_' + width + '.webp')) throw Error('Unindexed derivative');
    }

    const blocked = new Set<string>();
    if (asset.deletedAt > Date.now() - grace) blocked.add('30 day retention period');
    const references = (bytes: Buffer) =>
        bytes.includes(id) ||
        bytes.includes(stem) ||
        bytes.includes(asset.mediaIndex.index) ||
        bytes.includes(Buffer.from(_id.id));
    const bundles = new Set<string>();
    for (const collection of [
        rows.assets,
        rows.projects,
        rows.commits,
        rows.signage,
        rows.settings,
        rows.walls,
        rows.drafts,
        operationsCollections(db).jobs
    ]) {
        const filter =
            collection === rows.assets
                ? { _id: { $ne: _id } }
                : collection === rows.settings
                  ? { scope: 'workspace' }
                  : collection.collectionName === 'jobs'
                    ? { status: { $ne: 'completed' } }
                    : {};
        for await (const row of collection.find(filter)) {
            if (references(Buffer.from(BSON.serialize(row))))
                blocked.add(collection.collectionName);
            if (
                collection === rows.commits &&
                String(row.projectId) === project &&
                row.releaseArtifact &&
                row.releaseArtifact !== 'canvas'
            )
                bundles.add(row.releaseArtifact);
            if (collection === rows.walls && row.programPreview?.until > Date.now())
                blocked.add('active wall preview');
        }
    }
    for await (const release of workspace.releases.find({ project })) bundles.add(release.artifact);
    for (const artifact of bundles) {
        if (!hash.test(artifact)) throw Error('Invalid release hash');
        const bytes = await repo.read(artifact);
        const bundle = JSON.parse(bytes.toString());
        if (!Array.isArray(bundle.programs)) throw Error('Invalid release bundle');
        if (references(bytes)) blocked.add('published release');
    }
    for await (const head of workspace.heads.find({})) {
        if (head._id.endsWith('#refs')) continue;
        const source = repository(workspace, location.store, head._id.split(':')[0]);
        for (const file of head.files) {
            if (references(await source.read(file.hash))) {
                blocked.add('workspace source');
                break;
            }
        }
    }
    const destination = location.store?.namespace ?? resolve(location.directory);
    const raw = asset.videoOriginal;
    if (
        raw &&
        (!/^[a-f0-9]{32}_raw\.[a-z0-9]+$/.test(raw.file) ||
            !raw.file.startsWith(stem + '_raw.') ||
            !Number.isSafeInteger(raw.bytes) ||
            raw.bytes <= 0)
    )
        throw Error('Invalid video original');
    const plan = {
        ...(raw ? { raw } : {}),
        database: db.databaseName,
        destination,
        id,
        project,
        deletedAt: asset.deletedAt,
        index: asset.mediaIndex.index,
        pyramid,
        files: [...files]
    };
    const token = digest(JSON.stringify(plan));
    const receipt = await rows.receipts.findOne({ _id });
    if (receipt && receipt.token !== token) throw Error('Existing retirement plan differs');
    if (raw) {
        const size = location.store
            ? await location.store.size(videoKey(raw.file))
            : await assetReader(join(location.directory, '.video-inputs'), null).size(raw.file);
        if (size !== raw.bytes && !(size === null && receipt?.status === 'pending'))
            throw Error('Video original missing or changed');
    }
    const reader = assetReader(location.directory, location.store);
    for (const [name, size] of files) {
        const actual = await reader.size(name);
        if (actual === null && receipt?.status === 'pending') continue;
        if (actual !== size) throw Error('Storage is missing or changed');
        const part = [manifest.original, ...manifest.variants, manifest.poster].find(
            (p) => p?.file === name
        );
        const chunk = 1024 * 1024;
        for (let start = 0; start < size; start += chunk) {
            const end = Math.min(size, start + chunk) - 1;
            const bytes = Buffer.from(
                await new Response(await reader.stream(name, { start, end })).arrayBuffer()
            );
            if (bytes.length !== end - start + 1 || digest(bytes) !== part.hashes[start / chunk])
                throw Error('Storage hash mismatch');
        }
    }
    if (pyramid)
        await maintainPyramid(
            pyramid,
            location.store,
            receipt?.status === 'pending' ? 'resume' : 'inspect'
        );
    return { ...plan, blocked: [...blocked], token };
}

export async function retireUpload(
    db: Db,
    location: Location,
    id: string,
    confirmation: string,
    actor: string
) {
    const plan = await inspectRetirement(db, location, id);
    if (plan.blocked.length || plan.token !== confirmation || !actor.trim())
        throw Error('Blocked or unconfirmed retirement');
    const _id = new ObjectId(id);
    const rows = retentionCollections(db);
    const filter = { _id, deletedAt: plan.deletedAt, 'mediaIndex.index': plan.index };
    const majority = { writeConcern: { w: 'majority' as const } };
    await rows.receipts.updateOne(
        { _id, token: plan.token, status: 'pending' },
        { $setOnInsert: { actor, project: plan.project, started: new Date() } },
        { upsert: true, ...majority }
    );
    if (!(await rows.assets.findOne(filter))) throw Error('Upload changed');
    if (plan.pyramid) await maintainPyramid(plan.pyramid, location.store, 'remove');
    if (plan.raw) {
        if (location.store) await location.store.remove(videoKey(plan.raw.file));
        else
            await unlink(join(location.directory, '.video-inputs', plan.raw.file)).catch(
                (error: NodeJS.ErrnoException) => {
                    if (error.code !== 'ENOENT') throw error;
                }
            );
        const remaining = location.store
            ? await location.store.size(videoKey(plan.raw.file))
            : await assetReader(join(location.directory, '.video-inputs'), null).size(
                  plan.raw.file
              );
        if (remaining !== null) throw Error('Original removal incomplete');
    }
    for (const [name] of plan.files) {
        if (location.store) await location.store.remove(assetKey(name));
        else
            await unlink(join(location.directory, name)).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'ENOENT') throw error;
            });
        if ((await assetReader(location.directory, location.store).size(name)) !== null)
            throw Error('Removal incomplete');
    }
    await db.client.withSession((session) =>
        session.withTransaction(async () => {
            if (!(await rows.assets.deleteOne(filter, { session })).deletedCount)
                throw Error('Upload changed');
            await rows.imageText.deleteOne({ _id }, { session });
            await operationsCollections(db).audits.insertOne(
                {
                    action: 'ASSET_PURGED',
                    actorId: actor,
                    projectId: plan.project,
                    resourceType: 'asset',
                    resourceId: id,
                    createdAt: Date.now(),
                    outcome: 'success'
                },
                { session }
            );
            await rows.receipts.updateOne(
                { _id, token: plan.token },
                { $set: { status: 'completed', completed: new Date(), completedBy: actor } },
                { session }
            );
        }, majority)
    );
}

export async function restoreUpload(
    db: Db,
    location: Location,
    id: string,
    confirmation: string,
    actor: string
) {
    const plan = await inspectRetirement(db, location, id);
    if (plan.token !== confirmation || !actor.trim()) throw Error('Unconfirmed restoration');
    const rows = retentionCollections(db);
    const _id = new ObjectId(id);
    await db.client.withSession((session) =>
        session.withTransaction(
            async () => {
                if (await rows.receipts.findOne({ _id }, { session }))
                    throw Error('Retirement already started');
                const restored = await rows.assets.updateOne(
                    { _id, deletedAt: plan.deletedAt, 'mediaIndex.index': plan.index },
                    { $unset: { deletedAt: '', deletedBy: '' }, $set: { updatedAt: Date.now() } },
                    { session }
                );
                if (!restored.matchedCount) throw Error('Upload changed');
                await operationsCollections(db).audits.insertOne(
                    {
                        action: 'ASSET_RESTORED',
                        actorId: actor,
                        projectId: plan.project,
                        resourceType: 'asset',
                        resourceId: id,
                        createdAt: Date.now(),
                        outcome: 'success'
                    },
                    { session }
                );
            },
            { writeConcern: { w: 'majority' } }
        )
    );
}
