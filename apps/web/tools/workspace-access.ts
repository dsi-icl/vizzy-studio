import assert from 'node:assert/strict';

import type { AuthContext } from '@repo/db/documents';
import { ObjectId, type Collection } from 'mongodb';

import type { Repository } from '../src/server/workspace/store';

// Called after the HTTP harness has selected a disposable database and created a private project.
export async function checkWorkspaceAccess(
    { walls, audits }: { walls: Collection; audits: Collection },
    repo: Repository,
    base: string,
    headers: Record<string, string>
) {
    const { workspaceRequest } = await import('../src/server/workspace/api');
    const project = repo.id,
        commit = new ObjectId().toString(),
        wall = 'access-fixture';
    const { dbCol } = await import('../src/server/collections');
    const { ASSET_DIR } = await import('../src/lib/serverVariables');
    const { indexLibrary } = await import('../src/server/workspace/library');
    const path = 'library/clip';
    const filename = commit + '.mp4';
    const bytes = Buffer.alloc(1024 * 1024 + 7, 42);
    const file = ASSET_DIR + '/' + filename;
    await Bun.write(file, bytes);
    const { db } = await import('@repo/db');
    const { reconcileMedia } = await import('../src/lib/jobs/mediaResults');
    const upload = await dbCol.assets.insert({
        mediaProcessing: true,
        projectId: project,
        name: 'Clip',
        url: filename,
        size: bytes.length,
        createdBy: 'workspace@example.test',
        duration: 12
    });
    const { indexNextUpload } = await import('../src/server/workspace/mediaIndexer');
    const mural = 'library/mural';
    const tiled = await dbCol.assets.insert({
        projectId: project,
        name: 'Mural',
        url: filename,
        size: bytes.length,
        createdBy: 'workspace@example.test',
        deepZoom: {
            schemaVersion: 1,
            status: 'ready',
            width: 900,
            height: 450,
            tiles: { sourceId: 'fixture', tileSize: 512, maxZoom: 1, format: 'webp' }
        }
    });
    const bindings = { [path]: upload.id, [mural]: tiled.id };
    await assert.rejects(indexLibrary(repo, bindings), /indexing is incomplete/);
    assert.equal((await dbCol.assets.mediaIndexStatus(project)).processing, 1);
    assert.equal(await indexNextUpload(upload.id), false);
    // Finish a non-blocking upload, even when processing yielded no poster or widths.
    const { operationsCollections, projectLibraryCollections } =
        await import('@repo/db/project-library');
    await operationsCollections(db).jobs.insertOne({
        nodeId: commit,
        type: 'process_video_asset',
        payload: { uploadId: commit },
        status: 'completed',
        completedAt: new Date()
    });
    await reconcileMedia(db, [commit], ASSET_DIR);
    assert.equal((await dbCol.assets.findById(upload.id))?.mediaProcessing, undefined);
    const raw = projectLibraryCollections(db).assets;
    const filter = { _id: new ObjectId(upload.id) };
    // Simulate a crashed worker and fence any late write from it.
    await raw.updateOne(filter, {
        $set: { mediaIndexOwner: 'crashed', mediaRetryAt: Date.now() + 120000 },
        $unset: { mediaIndex: '' }
    });
    assert.equal(await indexNextUpload(upload.id), false);
    await raw.updateOne(filter, { $set: { mediaRetryAt: 0 } });
    const claims = await Promise.all([indexNextUpload(upload.id), indexNextUpload(upload.id)]);
    assert.ok(claims.filter(Boolean).length <= 1);
    await indexNextUpload(tiled.id);
    // The compiled gateway may also win either lease during its background sweep.
    for (const id of [upload.id, tiled.id]) {
        for (let n = 0; n < 50 && !(await dbCol.assets.findById(id))?.mediaIndex; n++)
            await Bun.sleep(50);
    }
    assert.equal(await dbCol.assets.finishMediaIndex(upload.id, 'crashed'), false);

    assert.deepEqual(await dbCol.assets.mediaIndexStatus(project), {
        processing: 0,
        queued: 0,
        indexing: 0,
        retry: 0,
        failed: 0
    });
    const media = await indexLibrary(repo, bindings);
    await assert.rejects(
        indexLibrary(repo, { 'library/missing': new ObjectId().toString() }),
        /Choose a project upload/
    );
    const artifact = await repo.put(
        Buffer.from(
            JSON.stringify({
                media,
                programs: [
                    { kind: 'application', name: 'Project', code: 'screen' },
                    { kind: 'controller', name: 'Project', code: 'general' },
                    { kind: 'controller', name: 'Map', code: 'specific' },
                    { kind: 'backend', name: 'Project', code: 'fixture' }
                ]
            })
        )
    );
    const { runs, releases } = (await import('../src/server/collections')).collections.workspace;
    const run = commit + ':backend:' + wall;
    const row = await walls.insertOne({
        _version: 2,
        wallId: wall,
        bindingRevision: 4,
        boundProjectId: project,
        boundCommitId: commit,
        boundSource: 'gallery',
        boundSlideId: 'one'
    });
    // A pre-claimed fixture keeps this independent of runtime availability on the test host.
    await runs.insertOne({
        _id: run,
        owner: 'fixture',
        attempt: 'local',
        due: new Date(),
        until: new Date(Date.now() + 60000),
        commands: []
    });
    await releases.insertOne({
        _id: commit,
        source: 'fixture',
        stage: 'default',
        created: new Date(),
        approvedBy: 'workspace@example.test',
        project,
        artifact,
        tasks: [],
        backend: false
    });
    const query = '?wall=' + wall + '&commit=' + commit + '&entry=';
    const preview = 'program?entry=controller/Map&preview=' + artifact;
    const portal = { portal: { wallId: wall, revision: 4, expiresAt: Date.now() + 60000 } };
    const device = (kind: 'wall' | 'controller' | 'gallery', wallId = wall) => ({
        device: { id: 'local-' + kind, wallId, kind }
    });
    const contextRequest = (authContext: AuthContext, path: string, body?: unknown) =>
        workspaceRequest(
            new Request(
                base + path,
                body
                    ? {
                          method: 'POST',
                          headers: { 'x-vizzy-workspace': '1' },
                          body: JSON.stringify(body)
                      }
                    : {}
            ),
            { authContext },
            project,
            path.split('?')[0]
        );
    try {
        assert.equal((await fetch(base + preview)).status, 403);
        assert.equal((await (await fetch(base + preview, { headers })).json()).code, 'specific');
        const live = 'program' + query + 'controller/Map';
        assert.equal((await fetch(base + live)).status, 403);
        assert.equal((await (await fetch(base + live, { headers })).json()).code, 'specific');
        const mediaCall = (ctx: AuthContext, name: string, input: unknown) =>
            contextRequest(ctx, 'call' + query + 'controller/Map', { name, input });
        for (const ctx of [portal, device('controller'), device('wall')]) {
            const info = (await (await mediaCall(ctx, '#assetInfo', { path })).json()).result;
            const map = (await (await mediaCall(ctx, '#assetInfo', { path: mural })).json()).result;
            assert.deepEqual(map.tiles, { tileSize: 512, maxZoom: 1, format: 'webp' });
            const tile = { path: mural, version: map.version, z: 1, x: 1, y: 0 };
            const response = await mediaCall(ctx, '#assetTile', tile);
            assert.deepEqual(await response.json(), { result: { data: btoa('RIFF0000WEBP') } });
            assert.equal((await mediaCall(ctx, '#assetTile', { ...tile, y: 1 })).status, 404);
            assert.equal(
                (await mediaCall(ctx, '#assetTile', { ...tile, version: 'old' })).status,
                409
            );
            assert.equal(info.duration, 12);
            assert.equal(info.size, bytes.length);
            assert.equal(info.file, undefined);
            const part = { path, version: info.version, index: 1 };
            const last = await mediaCall(ctx, '#assetPart', part);
            assert.deepEqual((await last.json()).result, {
                data: bytes.subarray(-7).toString('base64'),
                more: false
            });
            assert.equal(
                (await mediaCall(ctx, '#assetPart', { ...part, version: 'stale' })).status,
                409
            );
            assert.equal(
                (await mediaCall(ctx, '#assetPart', { ...part, variant: 800 })).status,
                404
            );
            assert.equal(
                (await mediaCall(ctx, '#assetInfo', { path: 'library/unlinked' })).status,
                404
            );
            assert.equal((await contextRequest(ctx, live)).status, 200);
            assert.equal((await contextRequest(ctx, preview)).status, 403);
            assert.equal((await contextRequest(ctx, 'tree')).status, 403);
            assert.equal(
                (await contextRequest(ctx, live.replace(commit, new ObjectId().toString()))).status,
                403
            );
        }
        // Same filename and size, different contents. Old releases must fail closed.
        await Bun.write(file, Buffer.alloc(bytes.length, 7));
        await dbCol.assets.moveToFolder([upload.id], { id: project, shared: false }, 'other');
        assert.deepEqual(await indexLibrary(repo, bindings), media);
        assert.equal(
            (
                await mediaCall(portal, '#assetPart', {
                    path,
                    version: media[path].version,
                    index: 1
                })
            ).status,
            409
        );
        for (const ctx of [
            device('gallery'),
            device('controller', 'other'),
            { portal: { ...portal.portal, wallId: 'other' } },
            { portal: { ...portal.portal, revision: 3 } },
            { portal: { ...portal.portal, expiresAt: Date.now() - 1 } },
            { user: { role: 'user' as const, email: 'other@example.test' } }
        ]) {
            assert.equal(
                (
                    await mediaCall(ctx, '#assetTile', {
                        path: mural,
                        z: 0,
                        x: 0,
                        y: 0,
                        version: media[mural].version
                    })
                ).status,
                403
            );
            assert.equal((await mediaCall(ctx, '#assetInfo', { path })).status, 403);
            assert.equal((await contextRequest(ctx, live)).status, 403);
            assert.equal(
                (
                    await contextRequest(ctx, 'call' + query + 'controller/Map', {
                        name: '#dispatch',
                        input: 'excluded'
                    })
                ).status,
                403
            );
        }
        await walls.updateOne(
            { _id: row.insertedId },
            { $set: { boundProjectId: new ObjectId().toString() } }
        );
        assert.equal((await contextRequest(portal, live)).status, 403);
        await walls.updateOne({ _id: row.insertedId }, { $set: { boundProjectId: project } });
        const admin = {
            user: {
                role: 'admin' as const,
                email: 'workspace@example.test',
                impersonatedBy: 'fixture'
            }
        };
        for (const action of ['token', 'wall-preview', 'freeze', 'releases'])
            assert.equal((await contextRequest(admin, action, {})).status, 403);
        const actor = { projectId: new ObjectId(project), actorId: 'portal:' + wall };
        const before = await audits.countDocuments(actor);
        assert.equal(
            (await contextRequest(portal, 'call' + query + 'controller/Map', { name: '#public' }))
                .status,
            200
        );
        assert.equal(await audits.countDocuments(actor), before);
        assert.equal(
            (await contextRequest(portal, 'program' + query + 'application/Project')).status,
            403
        );
        for (const source of [
            'application/Project',
            'controller/Map',
            'controller/Default',
            'controller/Project'
        ]) {
            assert.equal(
                (
                    await contextRequest(
                        source === 'application/Project' ? device('wall') : portal,
                        'call' + query + source,
                        {
                            name: '#dispatchOnce',
                            input: { value: 'fixture-private-input', key: 'same' }
                        }
                    )
                ).status,
                200
            );
        }
        const commands = (await runs.findOne({ _id: run }))!.commands!;
        assert.deepEqual(
            commands.map((c) => JSON.parse(c).entry),
            ['application/Project', 'controller/Map', 'controller/Project']
        );
        const log = await audits
            .find({ ...actor, action: 'workspace.dispatch', outcome: 'success' })
            .toArray();
        assert.equal(log.length, 3);
        assert.ok(log.some((r) => r.executionContext.details.entry === 'controller/Project'));
        assert.ok(!JSON.stringify(log).includes('fixture-private-input'));
        assert.ok(
            await audits.findOne({ ...actor, action: 'workspace.program', outcome: 'denied' })
        );
        assert.ok(
            await audits.findOne({
                projectId: new ObjectId(project),
                action: 'workspace.program',
                actorId: 'user:workspace@example.test',
                outcome: 'success'
            })
        );
        console.log(
            'PASS workspace HTTP identity, wall and commit checks, controller fallback, command origins and audit'
        );
    } finally {
        await walls.deleteOne({ _id: row.insertedId });
        await releases.deleteOne({ _id: commit });
        await runs.deleteOne({ _id: run });
    }
}
