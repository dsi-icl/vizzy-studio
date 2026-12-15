/// <reference types="bun" />
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MongoClient, ObjectId } from 'mongodb';
import * as Y from 'yjs';

import type { ObjectStore } from '../src/lib/assetStorage';
import { editFile, document, merge } from '../src/server/workspace/drafts';
import { commitFiles, gitHttp, history, forkSource } from '../src/server/workspace/git';
import { executionAvailable } from '../src/server/workspace/isolate';
import { scheduler, claim, checkpoint, type Release, type Run } from '../src/server/workspace/runs';
import { repository, type WorkspaceDB } from '../src/server/workspace/store';

export async function smokeWorkspace(store: ObjectStore | null = null) {
    const uri = process.env.VIZZY_TEST_MONGO;
    if (!uri) throw Error('Missing test replica set');
    const client = await MongoClient.connect(uri);
    const test = client.db('vizzy_test_' + randomUUID().replaceAll('-', ''));
    const db: WorkspaceDB = {
        client: client,
        heads: test.collection('heads'),
        objects: test.collection('objects'),
        access: test.collection('access')
    };
    const project = new ObjectId().toString();
    const a = repository(db, store, project),
        b = repository(db, store, project);
    const dir = await mkdtemp(join(tmpdir(), 'workspace-smoke-'));
    const serve = (repo: typeof b) =>
        Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch(req) {
                try {
                    return await gitHttp(
                        repo,
                        await repo.head(),
                        req,
                        new URL(req.url).pathname.slice(1)
                    );
                } catch (err) {
                    console.error(err);
                    return new Response(null, { status: 409 });
                }
            }
        });
    const server = serve(b);
    let peer = serve(a);
    async function git(...args: string[]) {
        const p = Bun.spawn(
            [
                'git',
                '-c',
                'commit.gpgSign=false',
                '-c',
                'user.name=Test',
                '-c',
                'user.email=test@localhost',
                '-c',
                'credential.helper=',
                ...args
            ],
            {
                cwd: dir,
                env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
                stdout: 'pipe',
                stderr: 'pipe'
            }
        );
        const stderr = await new Response(p.stderr).text();
        assert.equal(await p.exited, 0, stderr);
        return new Response(p.stdout).text();
    }
    try {
        const empty = await a.head();
        const attempts = await Promise.allSettled(
            [a, b].map((repo) => editFile(repo, empty, 'demo.ts', 'hello'))
        );
        assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
        let head = await a.head();
        const docs = await Promise.all([a, b].map((repo) => document(repo, head, 'demo.ts')));
        for (const [i, doc] of docs.entries()) {
            doc.clientID = i + 1;
            doc.getText('source').insert(5, String(i));
            head = await merge(
                a,
                head,
                'demo.ts',
                Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
            );
        }
        const saved = await commitFiles(b, head, 'First save');
        await git('clone', server.url.href, '.');
        assert.equal((await git('rev-parse', 'HEAD')).trim(), saved.commit);
        assert.equal(await readFile(join(dir, 'demo.ts'), 'utf8'), 'hello01');
        await writeFile(join(dir, 'demo.ts'), 'git change');
        await git('commit', '-am', 'Remote change');
        await git('push', 'origin', 'main');
        const pushed = await a.head();
        assert.equal((await a.source(pushed.files)).get('demo.ts'), 'git change');
        // Capture an immutable source revision before another client advances the branch.
        const archive = new Map<string, Buffer>();
        for (const digest of [pushed.pack, ...pushed.files.map((file) => file.hash)])
            archive.set(digest, await a.read(digest));
        const changed = await editFile(a, pushed, 'demo.ts', 'studio change');
        await commitFiles(a, changed, 'Studio edit');
        // Use separate collections and no connection to the source object store.
        const restoreDB: WorkspaceDB = {
            client,
            heads: test.collection('restoredHeads'),
            objects: test.collection('restoredObjects'),
            access: test.collection('restoredAccess')
        };
        const restored = repository(restoreDB, null, project);
        for (const [digest, data] of archive) assert.equal(await restored.put(data), digest);
        await restoreDB.heads.insertOne({ ...pushed });
        const recovered = await restored.head();
        assert.equal(recovered.commit, pushed.commit);
        assert.notEqual(recovered.commit, (await a.head()).commit);
        assert.equal((await restored.source(recovered.files)).get('demo.ts'), 'git change');
        assert.equal((await history(restored, recovered)).length, 2);
        console.log('PASS isolated revision restore from', store ? 'S3' : 'Mongo');
        await git('pull', '--ff-only');
        assert.equal(await readFile(join(dir, 'demo.ts'), 'utf8'), 'studio change');
        assert.equal((await history(b, await b.head())).length, 3);
        const initial = await a.head();
        const stage = 'a'.repeat(32);
        await forkSource(a, b.at(stage));
        const draft = await editFile(a, initial, 'demo.ts', 'pending');
        await git('switch', '-c', 'feat/chart');
        await writeFile(join(dir, 'demo.ts'), 'chart');
        await git('commit', '-am', 'chart');
        await git('push', '-u', 'origin', 'feat/chart');
        const chart = (await b.refs()).find((r) => r.name === 'feat/chart')!;
        assert.ok(chart.key);
        assert.equal(chart.commit, (await git('rev-parse', 'HEAD')).trim());
        assert.equal((await b.head()).version, draft.version);
        const refs = await git('ls-remote', '--heads', 'origin');
        for (const name of ['main', 'stage-' + stage, 'feat/chart'])
            assert.ok(refs.includes('refs/heads/' + name));
        await assert.rejects(git('push', 'origin', 'HEAD:main'), /shared draft/);
        await assert.rejects(
            git('push', 'origin', 'HEAD:refs/heads/feat/chart/bad'),
            /Conflicting branch/
        );
        await assert.rejects(git('push', 'origin', '--delete', 'feat/chart'), /Deleting/);
        await assert.rejects(
            git('push', 'origin', '--force', 'HEAD~1:refs/heads/feat/chart'),
            /fast-forward/
        );
        await assert.rejects(
            git('push', 'origin', 'HEAD:refs/heads/feat/a', 'HEAD:refs/heads/feat/b'),
            /one branch/
        );
        assert.equal((await b.refs()).length, 3);
        const source = a.at(chart.key);
        {
            const change = async (
                repo: typeof a,
                base: Awaited<ReturnType<typeof a.head>>,
                input: { name: string } | { hidden: boolean }
            ) =>
                client.withSession((session) =>
                    session.withTransaction(() => repo.changeRef(base, input, session))
                );
            const initial = await source.head();
            await assert.rejects(change(a, await a.head(), { hidden: true }), /protected/);
            await assert.rejects(
                change(a.at(stage), await a.at(stage).head(), { name: 'feat/invalid' }),
                /protected/
            );
            const renamed = await change(source, initial, { name: 'feat/moved' });
            assert.equal(renamed._id, initial._id);
            assert.equal(renamed.commit, initial.commit);
            await assert.rejects(change(source, initial, { name: 'feat/stale' }), /changed/);
            assert.match(await git('ls-remote', '--heads', 'origin'), /refs\/heads\/feat\/moved/);
            const hidden = await change(source, renamed, { hidden: true });
            assert.doesNotMatch(
                await git('ls-remote', '--heads', 'origin'),
                /refs\/heads\/feat\/moved/
            );
            await assert.rejects(git('push', 'origin', 'HEAD:refs/heads/feat/moved'), /Restore/);
            await assert.rejects(
                git('push', 'origin', 'HEAD:refs/heads/feat/moved/nested'),
                /Conflicting/
            );
            const visible = await change(source, hidden, { hidden: false });
            const restored = await change(source, visible, { name: 'feat/chart' });
            assert.equal(restored.pack, initial.pack);
            console.log(
                'PASS stable ref identity, protected refs, rename, hide, push rejection and restore'
            );
        }
        const updated = await commitFiles(
            source,
            await editFile(source, await source.head(), 'demo.ts', 'studio branch'),
            'branch edit'
        );
        await git('pull', '--ff-only');
        assert.equal((await git('rev-parse', 'HEAD')).trim(), updated.commit);
        await git('clone', peer.url.href, 'second');
        await git('-C', 'second', 'switch', 'feat/chart');
        await git('-C', 'second', 'commit', '--allow-empty', '-m', 'competing');
        await git('commit', '--allow-empty', '-m', 'winner');
        await git('push', 'origin', 'feat/chart');
        await assert.rejects(git('-C', 'second', 'push', 'origin', 'feat/chart'));
        await git('-C', 'second', 'pull', '--no-rebase', '--no-edit');
        await git('-C', 'second', 'push', 'origin', 'feat/chart');
        assert.equal(
            (await source.head()).commit,
            (await git('-C', 'second', 'rev-parse', 'HEAD')).trim()
        );
        await git('push', 'origin', 'HEAD:refs/heads/stage-' + stage);
        assert.equal((await b.at(stage).head()).commit, (await git('rev-parse', 'HEAD')).trim());
        assert.equal((await b.head()).commit, initial.commit);
        console.log(
            'Shared origin, two clones, stage refs, Studio edits, local merge and protected refs passed'
        );

        await git('pull', '--ff-only');
        await git('commit', '--allow-empty', '-m', 'left');
        await git('-C', 'second', 'commit', '--allow-empty', '-m', 'right');
        const tips = await Promise.all([
            git('rev-parse', 'HEAD'),
            git('-C', 'second', 'rev-parse', 'HEAD')
        ]);
        const race = await Promise.allSettled([
            git('push', 'origin', 'feat/chart'),
            git('-C', 'second', 'push', 'origin', 'feat/chart')
        ]);
        assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
        const winner = tips[race.findIndex((r) => r.status === 'fulfilled')].trim();
        peer.stop(true);
        peer = serve(repository(db, store, project));
        await git('clone', '--branch', 'feat/chart', peer.url.href, 'reopened');
        assert.equal((await git('-C', 'reopened', 'rev-parse', 'HEAD')).trim(), winner);
        assert.equal((await source.head()).commit, winner);
        const independent = repository(db, store, new ObjectId().toString());
        const otherServer = serve(independent);
        try {
            await git('push', otherServer.url.href, 'HEAD:refs/heads/feat/chart');
            assert.equal((await independent.refs())[0].commit, tips[0].trim());
        } finally {
            otherServer.stop(true);
        }
        assert.equal((await independent.refs())[0].name, 'feat/chart');
        assert.equal((await source.head()).commit, winner);
        console.log('Concurrent pushes on two HTTP listeners and reopening persisted refs passed');
        const runs = test.collection<Run>('runs');
        const owner = await claim(runs, 'task', 'a');
        assert.ok(owner);
        assert.equal(await claim(runs, 'task', 'b'), null);
        await runs.updateOne({ _id: 'task' }, { $set: { until: new Date(0) } });
        const successor = await claim(runs, 'task', 'b');
        assert.ok(successor);
        assert.ok(!(await checkpoint(runs, owner, 1, 0)));
        assert.ok(await checkpoint(runs, successor, 2, 0));
        if (!(await executionAvailable())) {
            if (process.env.TEST_WORKSPACE_RUNNER === '1')
                throw Error('Required Linux execution unavailable');
            console.log(
                'Git and lease checks passed. Isolated execution unavailable on this host.'
            );
            return;
        }
        const artifact = await a.put(
            Buffer.from(
                JSON.stringify({
                    programs: [
                        {
                            kind: 'backend',
                            code: 'globalThis.invoke=(state,event)=>({ticks:(state.ticks||0)+1,type:event.type})'
                        }
                    ]
                })
            )
        );
        const release: Release = {
            _id: 'release',
            project,
            artifact,
            source: saved.commit,
            stage: 'stage',
            tasks: [],
            backend: true,
            approvedBy: 'test',
            created: new Date()
        };
        const one = scheduler(runs, 'one'),
            two = scheduler(runs, 'two');
        await Promise.all([
            one.step(a, release, 'backend', 'wall'),
            two.step(b, release, 'backend', 'wall')
        ]);
        const key = 'release:backend:wall';
        const current = await runs.findOne({ _id: key });
        assert.equal(JSON.parse(current!.state!).ticks, 1);
        const [first, other] = current!.owner === 'one' ? [one, two] : [two, one];
        await first.step(a, release, 'backend', 'wall');
        assert.equal(JSON.parse((await runs.findOne({ _id: key }))!.state!).type, 'tick');
        await runs.updateOne({ _id: key }, { $set: { until: new Date(0) } });
        await first.step(a, release, 'backend', 'wall');
        assert.deepEqual(JSON.parse((await runs.findOne({ _id: key }))!.state!), {
            ticks: 3,
            type: 'start'
        });
        await runs.updateOne({ _id: key }, { $set: { until: new Date(0) } });
        await other.step(b, release, 'backend', 'wall');
        assert.deepEqual(JSON.parse((await runs.findOne({ _id: key }))!.state!), {
            ticks: 4,
            type: 'start'
        });
        first.prune(new Set());
        other.prune(new Set());
        console.log('Task fencing and persistent backend takeover passed');
        console.log(
            'Workspace concurrent creation, Yjs edits and Git clone/push/pull passed',
            store ? 'S3' : 'Mongo'
        );
    } finally {
        peer.stop(true);
        server.stop(true);
        await test.dropDatabase();
        await client.close();
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
}
if (import.meta.main) await smokeWorkspace();
