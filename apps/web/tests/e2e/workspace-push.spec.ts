import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { test, expect, type Page } from 'playwright/test';

import { STUDIO_EDIT } from '../../src/lib/studioWire';
import { actorStorageState, readHarnessManifest } from '../support/harness';
import { checkRecovery } from '../support/recovery';

test.use({ storageState: actorStorageState('user_admin') });
test('Git push refreshes connected editors and fences concurrent resolutions', async ({
    page,
    browser,
    baseURL
}) => {
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        !process.env.TEST_SECOND_GATEWAY ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Needs two isolated gateways'
    );
    test.setTimeout(100000);
    const id = readHarnessManifest().fixtures.convergenceProjectId;
    const api = '/api/projects/' + id;
    const base = api + '/workspace/';
    const headers = { 'x-vizzy-workspace': '1' };
    const token = await page.request.post(base + 'token', { headers });
    expect(token.ok()).toBe(true);
    const dir = await mkdtemp(join(tmpdir(), 'vizzy-push-'));
    const env = {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_COUNT: '2',
        GIT_CONFIG_KEY_0: 'http.extraHeader',
        GIT_CONFIG_VALUE_0:
            'Authorization: Basic ' +
            Buffer.from('admin@test.local:' + (await token.json()).token).toString('base64'),
        GIT_CONFIG_KEY_1: 'credential.helper',
        GIT_CONFIG_VALUE_1: ''
    };
    const git = (...args: string[]) =>
        promisify(execFile)(
            'git',
            ['-c', 'user.name=Different Author', '-c', 'user.email=author@example.test', ...args],
            { cwd: dir, env }
        );
    const file = 'push-review.ts';
    const name = 'feat/review-push';
    const save = async (text: string) => {
        await writeFile(join(dir, file), text);
        await git('add', file);
        await git('commit', '--no-gpg-sign', '-m', 'Change sample');
    };
    const second = await browser.newPage({
        baseURL: process.env.TEST_SECOND_GATEWAY,
        storageState: actorStorageState('user_editor')
    });
    try {
        await git('clone', baseURL + api + '/git', '.');
        await git('switch', '-c', name);
        await mkdir(join(dir, 'elements'), { recursive: true });
        await writeFile(
            join(dir, 'elements/Recovery.tsx'),
            "import {h,defineElement} from '@dsi-icl/vizzy-sdk';export default defineElement(()=><strong>Recovery preview</strong>);"
        );
        await git('add', 'elements/Recovery.tsx');
        await save('first');
        await git('push', 'origin', name);
        const refs = await (await page.request.get(base + 'branches')).json();
        const branch = refs.find((ref: { name: string }) => ref.name === name).key;
        const url = '/quarry/projects/' + id + '/source?branch=' + branch + '&file=' + file;
        const branchApi = base + 'branches/' + branch + '/';
        const { scope } = await (await page.request.get(branchApi + 'tree?recovery=1')).json();
        expect(scope).toMatch(/^[a-f0-9]{64}$/);
        await checkRecovery(browser, baseURL!, branchApi, url, scope);
        await page.goto('/quarry');
        await page.evaluate(
            async ({ scope, file }) => {
                localStorage.setItem('theme', 'dark');
                await new Promise<void>((resolve, reject) => {
                    const req = indexedDB.open('vizzy-code-recovery', 1);
                    req.onupgradeneeded = () => {
                        const store = req.result.createObjectStore('drafts', { keyPath: 'key' });
                        store.createIndex('scope', 'scope');
                        const row = {
                            v: 1,
                            scope,
                            path: file,
                            before: 'first',
                            local: 'from legacy',
                            updated: Date.now()
                        };
                        store.add({ ...row, key: 'legacy' });
                        store.add({ ...row, key: 'other', scope: 'other-account' });
                        store.add({ ...row, key: 'expired', updated: 1 });
                    };
                    req.onerror = () => reject(req.error);
                    req.onsuccess = () => {
                        req.result.close();
                        resolve();
                    };
                });
            },
            { scope, file }
        );
        await page.goto(url);
        const restore = page.getByRole('button', { name: 'Review local copy' });
        await expect(restore).toHaveCount(1);
        expect(await page.evaluate(() => localStorage.getItem('vizzy:browser:theme'))).toBe(
            'v1:dark'
        );
        expect(await page.evaluate(() => localStorage.getItem('theme'))).toBe('dark');
        const other = await page.context().newPage();
        await other.goto(url);
        await expect(other.getByRole('button', { name: 'Review local copy' })).toBeEnabled();
        await restore.click();
        await other.getByRole('button', { name: 'Review local copy' }).click();
        await expect(other.getByText(/already in use/).first()).toBeVisible();
        await other.close();
        await page.getByRole('button', { name: 'Resolve conflict' }).click();
        await expect(page.getByLabel('Combined result')).toHaveValue('from legacy');
        page.once('dialog', (dialog) => dialog.accept());
        await page.getByRole('button', { name: 'Discard my edits' }).click();
        await expect(page.locator('.cm-content')).toContainText('first');
        await second.goto(url);
        await expect(second.locator('.cm-content')).toContainText('first');
        await save('second');
        await git('push', 'origin', name);
        await expect(second.locator('.cm-content')).toContainText('second');
        await expect(
            second.getByText(/updated automatically.*admin@test.local pushed/)
        ).toBeVisible();
        await second.getByRole('button', { name: 'View changes' }).click();
        const review = second.getByRole('dialog', { name: 'Review file changes' });
        await expect(review.locator('.cm-merge-a .cm-changedLine')).toHaveText('first');
        await expect(review.locator('.cm-merge-b .cm-changedLine')).toHaveText('second');
        await review.getByRole('button', { name: 'Close' }).click();

        // An untouched file keeps its editor, selection and undo history.
        const existing = await second.locator('.cm-content').elementHandle();
        await writeFile(join(dir, 'notes.ts'), 'notes');
        await git('add', 'notes.ts');
        await git('commit', '--no-gpg-sign', '-m', 'Add notes');
        await git('push', 'origin', name);
        await expect(second.getByText('notes.ts', { exact: true })).toBeVisible();
        expect(await existing.evaluate((node) => node.isConnected)).toBe(true);
        await git('mv', file, 'renamed.ts');
        await git('commit', '--no-gpg-sign', '-m', 'Move sample');
        await git('push', 'origin', name);
        await second.getByRole('button', { name: 'Open renamed.ts' }).click();
        await expect(second.locator('.cm-content')).toContainText('second');
        await git('rm', 'renamed.ts');
        await git('commit', '--no-gpg-sign', '-m', 'Remove sample');
        await git('push', 'origin', name);
        await expect(second.getByText(/was deleted.*admin@test.local pushed/)).toBeVisible();
        await expect(second.locator('.cm-content')).toHaveCount(0);
        await save('second');
        await git('push', 'origin', name);

        // Hold one binary edit and one HTTP fallback before delivery. The push wins.
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
            release = resolve;
        });
        let connected = false;
        let binary = false,
            http = false;
        const edit = async (client: Page, text: string) => {
            await client.routeWebSocket('**/*', (socket) => {
                if (client === second) return;
                const server = socket.connectToServer();
                socket.onMessage(async (data) => {
                    if (typeof data !== 'string' && data[0] === STUDIO_EDIT) {
                        binary = true;
                        await held;
                    }
                    if (typeof data === 'string' && data.includes('"type":"studio"'))
                        connected = true;
                    server.send(data);
                });
            });
            await client.route('**/files/' + file, async (route) => {
                if (route.request().method() === 'POST') {
                    http = true;
                    await held;
                }
                await route.continue();
            });
            await client.goto(url + '&edit=1');
            const editor = client.locator('.cm-content');
            await expect(editor).toContainText('second');
            if (client === page) await expect.poll(() => connected).toBe(true);
            await editor.click();
            await client.keyboard.press('Control+End');
            await client.keyboard.insertText(text);
            await expect(client.getByText('Saving…', { exact: true })).toBeVisible();
        };
        try {
            await Promise.all([edit(page, ' Alice'), edit(second, ' Bob')]);
            await expect.poll(() => [binary, http], { timeout: 3000 }).toEqual([true, true]);
            await save('third');
            await git('push', 'origin', name);
        } finally {
            release();
        }
        for (const client of [page, second]) {
            await client.getByRole('button', { name: 'Resolve conflict' }).click();
            await expect(client.getByLabel('Combined result')).toHaveValue('third');
        }
        await page.getByLabel('Combined result').fill('third Alice');
        await second.getByLabel('Combined result').fill('third Bob');
        second.once('dialog', (dialog) => dialog.accept());
        await second.reload();
        await second.getByRole('button', { name: 'Review local copy' }).click();
        await second.getByRole('button', { name: 'Resolve conflict' }).click();
        await expect(second.getByLabel('Combined result')).toHaveValue('third Bob');
        // A write to another file must not invalidate the reviewed file.
        const current = await (await page.request.get(branchApi + 'tree')).json();
        const otherWrite = await page.request.put(branchApi + 'files/notes.ts', {
            headers,
            data: { version: current.version, text: 'other file changed' }
        });
        expect(otherWrite.ok()).toBe(true);
        await page.getByRole('button', { name: 'Save shared draft' }).click();
        await expect(page.locator('.cm-content')).toContainText('third Alice');
        const retry = second.getByRole('button', { name: 'Review latest' });
        if (!(await retry.isVisible()))
            await second.getByRole('button', { name: 'Save shared draft' }).click();
        await retry.click();
        await expect(review).toContainText('admin@test.local reconciled');
        await expect(review).toContainText('third Alice');
        await expect(second.getByLabel('Combined result')).toHaveValue('third Bob');
        await second.getByLabel('Combined result').fill('third Alice Bob');
        await second.getByRole('button', { name: 'Save shared draft' }).click();
        await expect(page.locator('.cm-content')).toContainText('third Alice Bob');
        // The branch's code history and its resolved edits live on Versions.
        await page.goto('/quarry/projects/' + id + '/versions?branch=' + branch);
        await expect(
            page.getByRole('listitem').filter({ hasText: /editor@test.local resolved edits/ })
        ).toBeVisible();
        const events = await (await page.request.get(branchApi + 'activity')).json();
        expect(events.slice(0, 2).map((row: { by: string }) => row.by)).toEqual([
            'editor@test.local',
            'admin@test.local'
        ]);
        expect(events.filter((row: { path?: string }) => !row.path)).toHaveLength(7);
        await save('fourth');
        await expect(git('push', 'origin', name)).rejects.toThrow(/shared draft/);
    } finally {
        await second.close();
        await rm(dir, { recursive: true, force: true });
    }
});
