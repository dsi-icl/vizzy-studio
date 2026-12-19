import assert from 'node:assert/strict';

import { workspaceCollections, projectLibraryCollections } from '@repo/db/project-library';
import { ObjectId, type Db } from 'mongodb';
import sharp from 'sharp';

import { assetKey, assetReader, tileKey, type ObjectStore } from '../src/lib/assetStorage';
import type { WorkspaceDocuments } from '../src/server/collections';
import { editFile } from '../src/server/workspace/drafts';
import { commitFiles, history } from '../src/server/workspace/git';
import { indexUpload, readUploadPart } from '../src/server/workspace/library';
import { openStorage } from '../src/server/workspace/persistence';
import { type Release } from '../src/server/workspace/runs';
import { repository } from '../src/server/workspace/store';

// Read through a new repository and object-store client after the offline restore.
// Do not reuse the in-process bundle cache or any source handles for verification.
export async function archiveProject(db: Db, store: ObjectStore) {
    const project = new ObjectId().toString(),
        id = new ObjectId().toString();
    const workspace = (d: Db) => workspaceCollections<WorkspaceDocuments>(d);
    const repo = (d: Db, s: ObjectStore) => repository(workspace(d), s, project);
    const partition = (d: Db) => openStorage(workspace(d), project, 'east');
    const main = repo(db, store);
    const path = 'project/screen.tsx';
    const source = 'export default () => "East"';
    const base = await commitFiles(
        main,
        await editFile(main, await main.head(), path, source),
        'Initial wall'
    );
    const branch = await main.createNamed('feat/east', base);
    const fork = main.at(branch._id.slice(25));
    const pinned = await commitFiles(
        fork,
        await editFile(fork, branch, path, source + ' + "!"'),
        'East wall'
    );
    const png = await sharp({
        create: { width: 900, height: 450, channels: 3, background: 'blue' }
    })
        .png()
        .toBuffer();
    const tile = await sharp(png).resize(512, 512).webp().toBuffer();
    const key = tileKey({ sourceId: id, x: 0, y: 0, z: 0 });
    const upload = {
        id,
        projectId: project,
        name: 'Mural',
        url: id + '.png',
        size: png.length,
        createdBy: 'fixture',
        createdAt: Date.now(),
        deepZoom: {
            schemaVersion: 1,
            status: 'ready',
            width: 900,
            height: 450,
            tiles: { sourceId: id, tileSize: 512, maxZoom: 1, format: 'webp' }
        }
    } as const;
    await store.put(assetKey(upload.url), new Blob([new Uint8Array(png)]));
    await store.put(key, new Blob([new Uint8Array(tile)]));
    const manifest = await indexUpload(upload, assetReader('', store));
    const index = await main.put(Buffer.from(JSON.stringify(manifest)));
    const mediaIndex = { version: manifest.version, index };
    await projectLibraryCollections(db).assets.insertOne({
        ...upload,
        _id: new ObjectId(id),
        projectId: new ObjectId(project),
        mediaIndex
    });
    const artifact = await main.put(
        Buffer.from(
            JSON.stringify({
                commit: pinned.commit,
                media: { 'library/mural': { id, ...mediaIndex, name: upload.name } }
            })
        )
    );
    const release: Release = {
        _id: new ObjectId().toString(),
        source: pinned.commit,
        pack: pinned.pack,
        stage: 'main',
        artifact,
        project,
        backend: true,
        approvedBy: 'fixture',
        created: new Date(),
        tasks: []
    };
    await workspace(db).releases.insertOne(release);
    await (
        await partition(db)
    )
        .prepare({
            changes: [{ scope: 'wall', name: 'counts', key: 'clicks', value: 7, expected: null }]
        })
        .save(async () => true);
    const saved = (await partition(db)).records;
    assert.equal(saved[0]?.value, 7);
    return async (target: Db, dest: ObjectStore) => {
        const restored = repo(target, dest);
        assert.equal((await restored.head()).commit, base.commit);
        const refs = await restored.refs();
        const ref = refs.find((r) => r.name === 'feat/east');
        assert.ok(ref?.key);
        const branchRepo = restored.at(ref.key);
        const head = await branchRepo.head();
        assert.equal((await history(branchRepo, head)).length, 2);
        assert.equal((await branchRepo.source(head.files)).get(path), source + ' + "!"');
        const pin = await workspace(target).releases.findOne({ _id: release._id });
        assert.equal(pin?.source, head.commit);
        const bundle = JSON.parse((await restored.read(pin!.artifact)).toString());
        assert.equal(bundle.commit, head.commit);
        const media = bundle.media['library/mural'];
        const row = await projectLibraryCollections(target).assets.findOne({
            _id: new ObjectId(media.id)
        });
        assert.equal(row?.mediaIndex.index, media.index);
        const snap = JSON.parse((await restored.read(media.index)).toString());
        const part = await readUploadPart(assetReader('', dest), snap, upload, {
            path: 'library/mural',
            version: media.version,
            index: 0
        });
        assert.deepEqual(Buffer.from(part.data, 'base64'), png);
        const tilePath = tileKey({ sourceId: snap.zoom.tiles.sourceId, x: 0, y: 0, z: 0 });
        assert.deepEqual(Buffer.from(await (await dest.read(tilePath)).arrayBuffer()), tile);
        assert.deepEqual((await partition(target)).records, saved);
        console.log(
            'PASS restored main, named branch, Git history, pin, indexed upload, tile and wall state'
        );
    };
}
