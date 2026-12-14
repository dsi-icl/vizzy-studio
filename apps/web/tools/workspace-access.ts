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
    const artifact = await repo.put(
        Buffer.from(
            JSON.stringify({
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
        for (const ctx of [portal, device('controller'), device('wall')]) {
            assert.equal((await contextRequest(ctx, live)).status, 200);
            assert.equal((await contextRequest(ctx, preview)).status, 403);
            assert.equal((await contextRequest(ctx, 'tree')).status, 403);
            assert.equal(
                (await contextRequest(ctx, live.replace(commit, new ObjectId().toString()))).status,
                403
            );
        }
        for (const ctx of [
            device('gallery'),
            device('controller', 'other'),
            { portal: { ...portal.portal, wallId: 'other' } },
            { portal: { ...portal.portal, revision: 3 } },
            { portal: { ...portal.portal, expiresAt: Date.now() - 1 } },
            { user: { role: 'user' as const, email: 'other@example.test' } }
        ]) {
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
