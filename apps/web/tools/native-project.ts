/// <reference types="bun" />
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { workspaceCollections } from '@repo/db/project-library';
import { MongoClient, ObjectId } from 'mongodb';

import type { WorkspaceDocuments } from '../src/server/collections';
import { editFile } from '../src/server/workspace/drafts';
import { commitFiles, gitHttp } from '../src/server/workspace/git';
import { repository } from '../src/server/workspace/store';

const uri = new URL(process.env.VIZZY_TEST_MONGO ?? '');
if (uri.protocol !== 'mongodb:' || !['localhost', '127.0.0.1'].includes(uri.hostname))
    throw Error('Use a disposable loopback MongoDB replica set');
const projects = process.argv.slice(2);
if (!projects.length) throw Error('Pass one or more Git checkout paths');
const client = await MongoClient.connect(uri.href);
const db = client.db('native_test_' + new ObjectId().toHexString());
const workspace = workspaceCollections<WorkspaceDocuments>(db);

async function verify(path: string) {
    const repo = repository(workspace, null, new ObjectId().toHexString());
    const dir = await mkdtemp(join(tmpdir(), 'native-project-'));
    const git = async (...args: string[]) =>
        (await promisify(execFile)('git', args, { cwd: dir })).stdout.trim();
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        async fetch(req) {
            return gitHttp(repo, await repo.head(), req, new URL(req.url).pathname.slice(1));
        }
    });
    try {
        await git('init', '-b', 'main');
        await git('fetch', '--no-tags', resolve(path), 'HEAD');
        const sha = await git('rev-parse', 'FETCH_HEAD');
        const probe = await fetch(new URL('git-receive-pack', server.url), {
            method: 'POST',
            body: '0000',
            headers: { 'content-type': 'application/x-git-receive-pack-request' }
        });
        assert.equal(probe.status, 200);
        assert.equal(probe.headers.get('content-type'), 'application/x-git-receive-pack-result');
        assert.equal(await probe.text(), '');
        assert.equal((await repo.head()).version, 0);
        await git(
            '-c',
            'http.postBuffer=65536',
            'push',
            server.url.href,
            'FETCH_HEAD:refs/heads/main'
        );
        const head = await repo.head();
        assert.equal(head.commit, sha);
        const files = await repo.source(head.files);
        assert.deepEqual(
            [...files.keys()].sort(),
            (await git('ls-tree', '-r', '--name-only', sha)).split('\n').sort()
        );
        await git('clone', server.url.href, 'copy');
        assert.equal(await git('-C', 'copy', 'rev-parse', 'HEAD'), sha);
        const note = 'native-round-trip-' + new ObjectId().toHexString() + '.md';
        await editFile(repo, head, note, 'Studio edit');
        const saved = await commitFiles(repo, await repo.head(), 'test: round trip Studio edit');
        await git('-C', 'copy', 'pull', '--ff-only');
        assert.equal(await git('-C', 'copy', 'rev-parse', 'HEAD'), saved.commit);
        assert.equal(await git('-C', 'copy', 'rev-parse', 'HEAD^'), sha);
        assert.equal(await git('-C', 'copy', 'show', 'HEAD:' + note), 'Studio edit');
        console.log(path, sha, files.size, 'files, push/clone/Studio/pull passed');
    } finally {
        await server.stop(true);
        await rm(dir, { recursive: true, force: true });
    }
}

try {
    for (const project of projects) await verify(project);
} finally {
    await db.dropDatabase();
    await client.close();
}
