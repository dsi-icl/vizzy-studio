import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { MongoClient, ObjectId } from 'mongodb';
import { test, expect } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });
// Optional external contract, using a local checkout and a loopback-only disposable project.
const app = process.env.VIZZY_PORT_PATH;
if (app)
    test('independent application can ship and receive a retried command', async ({ page }) => {
        test.setTimeout(100000);
        page.setDefaultTimeout(15000);
        const uri = new URL(process.env.SERVER_DATABASE_URL!);
        const gateway = new URL(process.env.TEST_SECOND_GATEWAY!);
        for (const url of [uri, gateway, new URL(readHarnessManifest().baseUrl)])
            expect(['localhost', '127.0.0.1']).toContain(url.hostname);
        expect(uri.pathname.startsWith('/vizzy_ui_disposable_')).toBe(true);
        const f = readHarnessManifest().fixtures.workspaceRelease!;
        const project = f.project;
        const base = '/api/projects/' + project + '/workspace/';
        const headers = { 'x-vizzy-workspace': '1' };
        const post = async (path: string, data: unknown) => {
            const r = await page.request.post(base + path, { headers, data });
            expect(r.ok(), await r.text()).toBe(true);
            return r.json();
        };
        const { token } = await post('token', {});
        const root = await mkdtemp(join(tmpdir(), 'vizzy-release-'));
        const git = async (...args: string[]) =>
            (
                await promisify(execFile)('git', args, {
                    cwd: root,
                    env: {
                        ...process.env,
                        GIT_TERMINAL_PROMPT: '0',
                        GIT_CONFIG_COUNT: '2',
                        GIT_CONFIG_KEY_0: 'http.extraHeader',
                        GIT_CONFIG_VALUE_0:
                            'Authorization: Basic ' +
                            Buffer.from(
                                readHarnessManifest().actors.user_admin.email + ':' + token
                            ).toString('base64'),
                        GIT_CONFIG_KEY_1: 'credential.helper',
                        GIT_CONFIG_VALUE_1: ''
                    }
                })
            ).stdout.trim();

        const client = await MongoClient.connect(uri.href);
        const walls = client.db().collection('walls');
        const wallId = new ObjectId(),
            wall = 'app-' + wallId;
        try {
            await page.goto('/quarry/projects/' + project + '/code');
            await git('init', '-b', 'main');
            await git('fetch', '--no-tags', resolve(app), 'HEAD');
            const sha = await git('rev-parse', 'FETCH_HEAD');
            await git('remote', 'add', 'origin', new URL(base + 'git', gateway).href);
            await git('push', 'origin', 'FETCH_HEAD:refs/heads/main');
            const tree = await (await page.request.get(base + 'tree')).json();
            expect(tree.commit).toBe(sha);
            const plan = await post('review', { version: tree.version, stageCommit: f.commit });
            expect(plan.source).toBe(sha);
            await page.goto('/quarry/projects/' + project + '/commits');
            await page.getByRole('button', { name: 'Review code' }).first().click();
            await expect(
                page.frameLocator('iframe[title="application/Project"]').locator('canvas')
            ).toBeVisible();
            await expect(
                page.frameLocator('iframe[title="controller/Project"]').getByRole('button').first()
            ).toBeVisible();
            await page.getByRole('button', { name: 'Pin and publish' }).click();
            await expect(page.getByRole('dialog')).toBeHidden({ timeout: 20000 });
            const release = (await post('review', { version: tree.version, stageCommit: f.commit }))
                .published;
            expect(release).toBeTruthy();
            await walls.insertOne({
                _id: wallId,
                _version: 2,
                wallId: wall,
                boundSource: 'gallery',
                boundCommitId: release,
                boundProjectId: project,
                boundSlideId: f.slide
            });
            const call = 'call?entry=controller/Project&wall=' + wall + '&commit=' + release;
            const state = async () => (await post(call, { name: '#public' })).result;
            await expect.poll(state, { timeout: 15000 }).toBeTruthy();
            const input = JSON.parse(process.env.VIZZY_PORT_COMMAND!);
            const expected = JSON.parse(process.env.VIZZY_PORT_EXPECT!);
            expect(await state()).not.toMatchObject(expected);
            const command = { name: '#dispatchOnce', input: { key: 'retry', value: input } };
            await post(call, command);
            await post(call, command);
            await expect.poll(state, { timeout: 15000 }).toMatchObject(expected);
            const conflict = await page.request.post(base + call, {
                headers,
                data: { ...command, input: { key: 'retry', value: null } }
            });
            expect(conflict.status()).toBe(409);
            await post(call, command);
            expect(
                (
                    await client
                        .db()
                        .collection<{ _id: string; receipts: unknown[] }>('workspaceRuns')
                        .findOne({ _id: release + ':backend:' + wall })
                )?.receipts
            ).toHaveLength(1);
            console.log('Published', sha, 'and verified controller delivery');
        } finally {
            await walls.deleteOne({ _id: wallId });
            await client.close();
            await rm(root, { recursive: true, force: true });
        }
    });
