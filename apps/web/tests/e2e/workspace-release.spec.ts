import { execFile } from 'node:child_process';
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { MongoClient, ObjectId } from 'mongodb';
import { test, expect } from 'playwright/test';

import { actorStorageState, layerRow, readHarnessManifest, saveVersion } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });
test('link an external Git branch, compare builds and restore a pin without moving source', async ({
    page
}) => {
    test.setTimeout(180000);
    page.setDefaultTimeout(15000);
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Requires isolated Linux runner and a freshly seeded workspace'
    );
    const f = readHarnessManifest().fixtures.workspaceRelease;
    if (!f) throw Error('Seed a disposable release project');
    const project = f.project;
    let base = '/api/projects/' + project + '/workspace/';
    const headers = { 'x-vizzy-workspace': '1' };
    const tree = async () => (await page.request.get(base + 'tree')).json();
    const post = async (path: string, data: Record<string, unknown>) => {
        const result = await page.request.post(base + path, { headers, data });
        expect(result.ok(), await result.text()).toBe(true);
        return result.json();
    };

    const main = base;
    const starting = await tree();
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
    const db = await MongoClient.connect(uri.href);
    const walls = db.db().collection('walls');
    const wallIds = ['a', 'b'].map(() => new ObjectId());
    const runs = db.db().collection<{ _id: string; state?: string }>('workspaceRuns');
    const count = async (release: string, wall: string) =>
        JSON.parse((await runs.findOne({ _id: release + ':backend:' + wall }))?.state ?? '{}')
            .public?.count ?? 0;
    try {
        const hydrationErrors: string[] = [];
        page.on('console', (message) => {
            if (
                message.type() === 'error' &&
                /hydration failed|react error #418/i.test(message.text())
            )
                hydrationErrors.push(message.text());
        });
        const filename = 'Chart-' + project + '.png';
        await page.goto('/quarry/projects/' + project + '/media');
        await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
        await expect(page.getByAltText('Code for uploading from a phone')).toBeVisible();
        expect(hydrationErrors).toEqual([]);
        const inputAsset = {
            name: filename,
            mimeType: 'image/png',
            buffer: await readFile(join(process.cwd(), 'apps/web/public/favicon-96x96.png'))
        };
        const selectFile = () =>
            page.getByRole('dialog').locator('input[type=file]').setInputFiles(inputAsset);
        if (process.env.VIZZY_S3_ENDPOINT) {
            // Persist only a prefix, then lose the browser before it can submit the rest.
            const partial = Promise.withResolvers<string>();
            await page.route('**/api/uploads/*', async (route) => {
                const req = route.request();
                if (req.method() !== 'PATCH') return route.continue();
                const saved = await page.request.patch(req.url(), {
                    headers: {
                        'Tus-Resumable': '1.0.0',
                        'Upload-Offset': '0',
                        'Content-Type': 'application/offset+octet-stream'
                    },
                    data: inputAsset.buffer.subarray(0, 24)
                });
                if (saved.status() !== 204)
                    partial.reject(Error('Partial write ' + saved.status()));
                else partial.resolve(req.url());
                await route.fulfill({ status: 400 });
            });
            await selectFile();
            const url = await partial.promise;
            await page.unroute('**/api/uploads/*');
            await page.reload();
            await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
            await expect(page.getByAltText('Code for uploading from a phone')).toBeVisible();
            const resumed = page.waitForRequest((r) => r.method() === 'PATCH' && r.url() === url);
            await selectFile();
            expect((await resumed).headers()['upload-offset']).toBe('24');
        } else await selectFile();
        await expect(
            page
                .getByText('Transfer complete. Check Media for processing status.', { exact: true })
                .first()
        ).toBeVisible({
            timeout: 30000
        });
        const uploads = db.db().collection('assets');
        const lookup = { projectId: new ObjectId(project), name: filename };
        await expect
            .poll(async () => (await uploads.findOne(lookup))?.sizes, { timeout: 20000 })
            .toContain(50);
        await expect
            .poll(async () => (await uploads.findOne(lookup))?.mediaIndex, { timeout: 20000 })
            .toEqual({
                version: expect.stringMatching(/^[a-f0-9]{64}$/),
                index: expect.stringMatching(/^[a-f0-9]{64}$/)
            });
        const upload = await uploads.findOne(lookup);
        if (!upload) throw Error('Missing release media');
        await page.goto('/quarry/projects/' + project + '/source');
        await git('init', '-b', 'feat/chart');
        await git(
            'remote',
            'add',
            'origin',
            new URL(
                '/api/projects/' + project + '/git',
                process.env.TEST_SECOND_GATEWAY ?? page.url()
            ).href
        );
        for (const dir of ['project', 'elements', 'server', 'tasks', 'assets'])
            await mkdir(join(root, dir));
        await writeFile(
            join(root, 'elements', 'Chart.tsx'),
            `import {defineElement,h} from '@dsi-icl/vizzy-sdk';
export const parameters={title:{label:'Heading',default:'Chart'},bars:{label:'Recent samples',default:32,min:4,max:64}} as const;
export default defineElement(({parameters:p})=><strong>{p?.title??'Chart'} · Sample count</strong>);`
        );
        await writeFile(
            join(root, 'project', 'controller.tsx'),
            `import {defineElement,h} from '@dsi-icl/vizzy-sdk';export default defineElement(()=><button>Pause</button>);`
        );
        await writeFile(
            join(root, 'server', 'index.ts'),
            `export default (prev,event)=>({public:{
                count:(prev.public?.count??0)+1,
                clicks:(prev.public?.clicks??0)+event.commands.filter(c=>c.entry==='controller/Project'&&c.input==='click').length
            }})`
        );
        await writeFile(join(root, 'tasks', 'Probe.ts'), 'export default ()=>42');
        await writeFile(join(root, 'tasks', 'Bound.ts'), 'export default (job,n=0)=>(n??0)+1');
        await writeFile(join(root, 'assets', 'chart.json'), '{"points":3}');
        await git('add', '.');
        await git(
            '-c',
            'user.email=fixture@example.test',
            '-c',
            'user.name=Fixture',
            'commit',
            '--no-gpg-sign',
            '-m',
            'Chart'
        );
        await git('push', '-u', 'origin', 'feat/chart');
        const sha = await git('rev-parse', 'HEAD');
        expect((await tree()).commit).toBe(starting.commit);
        const branches = await (await page.request.get(main + 'branches')).json();
        const key = branches.find((r: { name: string }) => r.name === 'feat/chart').key;
        base += 'branches/' + key + '/';
        // Branches are renamed, archived and restored from their history on the Versions page.
        await page.goto('/quarry/projects/' + project + '/versions?branch=' + key);
        const history = (name: string) => page.getByRole('region', { name: 'History of ' + name });
        const more = (name: string) => page.getByRole('button', { name: 'More for ' + name });
        const rename = async (from: string, to: string) => {
            await more(from).click();
            await page.getByRole('menuitem', { name: 'Rename…' }).click();
            const dialog = page.getByRole('dialog', { name: 'Rename ' + from });
            await dialog.getByLabel('New name').fill(to);
            await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
            await expect(history(to)).toBeVisible();
        };
        await rename('feat/chart', 'feat/review');
        await more('feat/review').click();
        await page.getByRole('menuitem', { name: 'Archive…' }).click();
        await page
            .getByRole('alertdialog')
            .getByRole('button', { name: 'Archive', exact: true })
            .click();
        const restore = history('feat/review').getByRole('button', { name: 'Restore' });
        await expect(restore).toBeVisible();
        expect(await git('ls-remote', '--heads', 'origin')).not.toContain('feat/review');
        await restore.click();
        await expect(more('feat/review')).toBeVisible();
        await rename('feat/review', 'feat/chart');
        // Task settings opens the branch's schedules in Run, in the same tab.
        await page.goto('/quarry/projects/' + project + '/source?branch=' + key);
        const taskSettings = page.getByRole('link', { name: 'Task settings', exact: true });
        await expect(taskSettings).toHaveAttribute(
            'href',
            /\/quarry\/projects\/\w+\/run.*#settings$/
        );
        await expect(taskSettings).not.toHaveAttribute('target', /./);
        await taskSettings.click();
        await page.waitForURL('**/run**');
        await page.getByRole('tab', { name: /^Tasks/ }).click();
        await expect(
            page.getByRole('heading', { name: 'Schedules from feat/chart', exact: true })
        ).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/source\?branch=/);
        await expect(
            page.getByRole('button', { name: 'Branch: feat/chart. Switch branch' })
        ).toBeVisible();
        expect(await git('ls-remote', '--heads', 'origin')).toContain('feat/chart');
        const first = await tree();
        expect(first.commit).toBe(sha);
        const settings = await page.request.put(base + 'settings', {
            headers,
            data: {
                version: 0,
                value: {
                    sdk: 1,
                    library: { 'library/charts/logo': String(upload._id) },
                    schedules: { Probe: 60, Bound: 60 },
                    boundTasks: ['Bound']
                }
            }
        });
        expect(settings.ok(), await settings.text()).toBe(true);
        // Open in Edit on the paired branch: its slides start from main's working copy.
        await page.goto('/quarry/editor/' + project + '?branch=' + key);
        await page.waitForURL('**/editor/*/*/**');
        const head = page.url().split('/editor/')[1].split('/')[1];
        const fork = await db
            .db()
            .collection('commits')
            .findOne({ _id: new ObjectId(head) });
        expect(fork?.workspaceBranch).toBe(key);
        expect(String(fork?.parentId)).toBe(f.commit);
        expect(head).not.toBe(f.commit);
        const currentStage = async () =>
            (
                await db
                    .db()
                    .collection('projects')
                    .findOne({ _id: new ObjectId(project) })
            )?.stages[0];
        expect(String((await currentStage()).headCommitId)).toBe(f.commit);

        await expect(await layerRow(page, 'Editable harness layer')).toBeVisible();
        // Live element lists the project's elements; the placed element is selected, and its
        // Settings… are in the inspector's Element tab.
        await page.getByRole('button', { name: 'Live element' }).click();
        await page.getByRole('menuitem', { name: 'Chart', exact: true }).click();
        await page.getByRole('tab', { name: 'Element' }).click();
        await page.getByRole('button', { name: 'Settings…' }).click();
        const dialog = page.getByRole('dialog', { name: 'Chart settings' });
        await dialog.getByLabel('Heading').fill('London tally');
        await dialog.getByLabel('Recent samples').fill('80');
        await dialog.getByRole('button', { name: 'Apply settings' }).click();
        await expect(dialog.getByRole('alert')).toContainText('Invalid value');
        await dialog.getByLabel('Recent samples').fill('12');
        await dialog.getByRole('button', { name: 'Apply settings' }).click();
        await expect(dialog).toBeHidden();
        const review = async (version: number) => post('review', { version, stageCommit: head });
        await expect
            .poll(async () => JSON.stringify((await review(first.version)).content), {
                timeout: 15000
            })
            .toContain('London tally');
        // Only saved versions are published (decision 91): save the branch's slides as a
        // version in Edit before each publication.
        const saveBranchVersion = async () => {
            if (!page.url().includes('/editor/')) {
                await page.goto('/quarry/editor/' + project + '?branch=' + key);
                await page.waitForURL('**/editor/*/*/**');
                await expect(await layerRow(page, 'Editable harness layer')).toBeVisible();
            }
            await saveVersion(page);
            await expect(page.getByRole('dialog', { name: 'Save version' })).toBeHidden();
        };
        // Versions on the paired branch: Publish… offers that branch's saved version.
        const stages = '/quarry/projects/' + project + '/versions?branch=' + key;
        // Lose the first acknowledgements after Mongo has committed. Retry the actual browser requests.
        const replayed = new Set<string>();
        await page.route(/\/workspace\/branches\/[^/]+\/(freeze|releases)$/, async (route) => {
            const path = new URL(route.request().url()).pathname.split('/').pop()!;
            if (replayed.has(path)) return route.continue();
            const initial = await route.fetch();
            if (!initial.ok()) return route.fulfill({ response: initial });
            const retried = await route.fetch();
            expect(retried.status()).toBe(200);
            expect(await retried.json()).toEqual(await initial.json());
            replayed.add(path);
            await route.fulfill({ response: retried });
        });
        async function publish() {
            await page.goto(stages);
            // Publish… lists every saved version; a feat/chart version with code opens the
            // release review, which pins it.
            const chooser = page.getByRole('dialog', { name: /^Publish / });
            const reviewing = page.getByRole('dialog', { name: /^Review and publish/ });
            // The server-rendered button can precede hydration. Retry only
            // opening the read-only dialogs, never the publication itself.
            await expect(async () => {
                if (!(await reviewing.isVisible())) {
                    if (!(await chooser.isVisible()))
                        await page
                            .getByRole('region', { name: 'Releases' })
                            .getByRole('button', { name: 'Publish…', exact: true })
                            .first()
                            .click({ timeout: 1500 });
                    await chooser
                        .getByRole('radio', { name: /feat\/chart/ })
                        .first()
                        .check({ timeout: 1500 });
                    await chooser
                        .getByRole('button', { name: 'Review and publish…' })
                        .click({ timeout: 1500 });
                }
                await expect(reviewing).toBeVisible({ timeout: 1500 });
            }).toPass({ timeout: 12000 });
            await expect(
                page.frameLocator('iframe[title="element/Chart"]').locator('body')
            ).toContainText('London tally', { timeout: 20000 });
            await expect(
                page
                    .frameLocator('iframe[title="controller/Project"]')
                    .getByRole('button', { name: 'Pause' })
            ).toBeVisible();
            await expect(reviewing.getByRole('region', { name: 'Linked media' })).toContainText(
                'library/charts/logo'
            );
            await reviewing.locator('summary').filter({ hasText: 'element/Chart' }).click();
            await expect(reviewing).toContainText('elements/Chart.tsx');
            await reviewing.getByRole('button', { name: 'Pin and publish' }).click();
            await expect(reviewing).toBeHidden({ timeout: 20000 });
        }
        await saveBranchVersion();
        await publish();
        // A saved version is already immutable, so the review pins it without a freeze.
        expect([...replayed]).toEqual(['releases']);
        const live = await review(first.version);
        expect(live.comparison.changes).toEqual([]);
        const media = async (name: string, input: unknown) =>
            (await post('call?entry=element/Chart&preview=' + live.artifact, { name, input }))
                .result;
        const path = 'library/charts/logo';
        const info = await media('#assetInfo', { path });
        expect(info.id).toBe(String(upload._id));
        expect(info.variants.map((v: { width: number }) => v.width)).toEqual([50, 96]);
        const part = { path, version: info.version, index: 0, variant: 50 };
        const original = await media('#assetPart', part);
        expect(Buffer.from(original.data, 'base64').length).toBe(info.variants[0].size);
        expect((await media('#assetInfo', { path: 'assets/chart.json' })).size).toBe(12);
        // Folder changes and removal from the live library must not invalidate this release.
        await uploads.updateOne(lookup, { $set: { folder: 'Moved', deletedAt: Date.now() } });
        try {
            expect(await media('#assetPart', part)).toEqual(original);
        } finally {
            await uploads.updateOne(lookup, { $unset: { folder: '', deletedAt: '' } });
        }
        const wallNames = wallIds.map((id) => 'fixture-' + String(id));
        await walls.insertMany(
            wallIds.map((_id, i) => ({
                _id,
                _version: 2,
                wallId: wallNames[i],
                boundSource: 'gallery',
                boundCommitId: live.published,
                boundProjectId: project,
                boundSlideId: f.slide
            }))
        );
        for (const action of ['publish', 'unpublish']) {
            const response = await page.request.get(main + 'impact?stage=main&action=' + action);
            expect(response.ok(), await response.text()).toBeTruthy();
            const impact = await response.json();
            expect(impact.published).toBe(live.published);
            expect(impact.wallNames.sort()).toEqual([...wallNames].sort());
            expect(impact.before).toBeTruthy();
            expect(impact.after).toBeNull();
            expect(impact.tasksBefore.sort()).toEqual(['Bound (bound)', 'Probe']);
            expect(impact.tasksAfter).toEqual([]);
        }
        // Versions has no default-stage action any more, so its impact is refused.
        expect((await page.request.get(main + 'impact?stage=main&action=default')).status()).toBe(
            400
        );
        for (const wall of wallNames)
            await expect
                .poll(() => count(live.published, wall), { timeout: 20000 })
                .toBeGreaterThan(0);
        await expect
            .poll(
                async () => (await runs.findOne({ _id: live.published + ':task:Probe' }))?.state,
                { timeout: 20000 }
            )
            .toBe('42');
        // A request retried on one wall must not suppress the same key on another.
        const invoke = async (wall: string, name: string, input?: unknown) =>
            (
                await post(
                    'call?entry=controller/Project&commit=' + live.published + '&wall=' + wall,
                    { name, input }
                )
            ).result;
        for (const [index, wall] of wallNames.entries()) {
            for (let repeat = 0; repeat < 2; repeat++)
                await invoke(wall, '#dispatchOnce', { key: 'local-action', value: 'click' });
            await expect
                .poll(async () => (await invoke(wall, '#public')).clicks, { timeout: 15000 })
                .toBe(1);
            if (index === 0) expect((await invoke(wallNames[1], '#public')).clicks).toBe(0);
        }
        const task = live.published + ':task:Probe';
        const activity = async () =>
            (await (await page.request.get(base + 'runtime')).json()).recent.find(
                (row: { id: string }) => row.id === task
            );
        const receipt = await activity();
        expect(receipt).toMatchObject({
            progress: 100,
            pending: 0,
            active: false,
            expires: expect.any(Number)
        });
        expect(receipt).not.toHaveProperty('commands');
        const report = await (await page.request.get(base + 'runtime')).json();
        expect(report.revisions).toContainEqual({ commit: live.published, problem: null });
        const overview = await page.context().newPage();
        await overview.goto('/quarry/projects/' + project);
        // The publication overview lives in Overview's Needs attention (STU-P-18); the walls and
        // the release each shows are in Run's Walls tab.
        const summary = overview.getByRole('region', { name: 'Needs attention' });
        await expect(summary).toContainText('On 2 walls');
        await summary.getByRole('link', { name: 'Run', exact: true }).click();
        await overview.getByRole('tab', { name: /^Walls/ }).click();
        // The panel being left stays mounted while it animates out, so name the one shown.
        await expect(overview.getByRole('tabpanel', { name: /^Walls/ })).toContainText(
            'release ' + live.published.slice(-8)
        );
        await overview.close();
        expect(report.media).toEqual({
            processing: 0,
            queued: 0,
            indexing: 0,
            retry: 0,
            failed: 0
        });
        const cancel = { run: task, controlVersion: receipt.controlVersion, action: 'cancel' };
        await post('runtime/tasks', cancel);
        await post('runtime/tasks', cancel);
        const stopped = await activity();
        expect(stopped.status).toBe('cancelled');
        await post('runtime/tasks', {
            run: task,
            controlVersion: stopped.controlVersion,
            action: 'restart'
        });
        await expect
            .poll(async () => (await activity()).status, { timeout: 15000 })
            .toBe('complete');
        const stale = await page.request.post(base + 'runtime/tasks', { headers, data: cancel });
        expect(stale.status()).toBe(409);
        await git(
            '-c',
            'user.email=fixture@example.test',
            '-c',
            'user.name=Fixture',
            'commit',
            '--no-gpg-sign',
            '--allow-empty',
            '-m',
            'Advance after publish'
        );
        await git('push', 'origin', 'feat/chart');
        const advanced = await tree();
        expect(advanced.commit).not.toBe(sha);
        const archived = await page.request.get(
            '/api/projects/' +
                project +
                '/workspace/pinned-source?commit=' +
                live.published +
                '&path=elements%2FChart.tsx'
        );
        expect(archived.ok()).toBeTruthy();
        expect(await archived.json()).toMatchObject({ source: sha, text: expect.any(String) });
        const file = 'files/elements/Chart.tsx';
        const old = await (await page.request.get(base + file)).json();
        const edit = await page.request.put(base + file, {
            headers,
            data: {
                version: advanced.version,
                text: old.text.replace('Sample count', 'Sample total')
            }
        });
        expect(edit.ok(), await edit.text()).toBe(true);
        const second = await post('commits', {
            version: (await edit.json()).version,
            message: 'Change chart label'
        });
        await git('pull', '--ff-only');
        expect(await git('rev-parse', 'HEAD')).toBe(second.commit);
        expect(
            (await post('review', { version: second.version, stageCommit: live.published })).source
        ).toBe(sha);
        const comparison = await review(second.version);
        expect(comparison.comparison.changes).toContainEqual(
            expect.objectContaining({ action: 'Changed', label: 'element/Chart' })
        );
        await saveBranchVersion();
        await publish();
        const next = (await review(second.version)).published;
        expect(next).not.toBe(live.published);
        await walls.updateOne({ _id: wallIds[0] }, { $set: { boundCommitId: next } });
        await expect.poll(() => count(next, wallNames[0]), { timeout: 20000 }).toBeGreaterThan(0);
        const oldBound = live.published + ':task:Bound';
        const oldShared = live.published + ':task:Probe';
        await expect
            .poll(async () => (await runs.findOne({ _id: oldBound }))?.state, { timeout: 15000 })
            .toBe('1');
        await runs.updateMany(
            { _id: { $in: [oldBound, oldShared] } },
            { $set: { due: new Date(0) } }
        );
        await expect
            .poll(async () => (await runs.findOne({ _id: oldBound }))?.state, { timeout: 15000 })
            .toBe('2');
        const held = await db
            .db()
            .collection<{ _id: string; due: Date }>('workspaceRuns')
            .findOne({ _id: oldShared });
        expect(held?.due.getTime()).toBe(0);
        const before = await count(live.published, wallNames[1]);
        // Restoring is publishing the earlier pinned version again: Publish… lists it, and its
        // review compares it with the live release.
        await page.goto(stages);
        await page
            .getByRole('region', { name: 'Releases' })
            .getByRole('button', { name: 'Publish…', exact: true })
            .first()
            .click();
        const chooser = page.getByRole('dialog', { name: /^Publish / });
        // The earlier release is the one saved feat/chart version not live now; the branch's
        // latest edits are listed too, and are not a pinned release.
        await chooser.getByRole('radio', { name: /^Version \d+ · from feat\/chart/ }).check();
        await chooser.getByRole('button', { name: 'Review and publish…' }).click();
        const restoring = page.getByRole('dialog', { name: /^Review and publish/ });
        await expect(restoring).toContainText('Changes from published revision');
        await restoring.getByRole('button', { name: 'Restore pinned release' }).click();
        await expect(restoring).toBeHidden();
        expect((await review(second.version)).published).toBe(live.published);
        await expect
            .poll(
                async () =>
                    (
                        await db
                            .db()
                            .collection<{ _id: string; due: Date }>('workspaceRuns')
                            .findOne({ _id: oldShared })
                    )?.due.getTime(),
                { timeout: 15000 }
            )
            .toBeGreaterThan(0);
        await expect
            .poll(() => count(live.published, wallNames[1]), { timeout: 20000 })
            .toBeGreaterThan(before);
        expect(String((await currentStage()).headCommitId)).toBe(f.commit);
        // The new pin is now unpublished. After its last gallery binding leaves,
        // only the restored release is allowed to publish another result.
        const former = next + ':task:Bound';
        await walls.updateOne({ _id: wallIds[0] }, { $set: { boundCommitId: live.published } });
        await runs.updateMany({ _id: { $in: [former, oldBound] } }, { $set: { due: new Date(0) } });
        await expect
            .poll(async () => (await runs.findOne({ _id: oldBound }))?.state, { timeout: 15000 })
            .toBe('3');
        expect(
            (
                await db
                    .db()
                    .collection<{ _id: string; due: Date }>('workspaceRuns')
                    .findOne({ _id: former })
            )?.due.getTime()
        ).toBe(0);
        await walls.deleteOne({ _id: wallIds[0] });
        const rejected = await page.request.post(
            base +
                'call?entry=controller/Project&commit=' +
                live.published +
                '&wall=' +
                wallNames[0],
            { headers, data: { name: '#public' } }
        );
        expect(rejected.status()).toBe(403);
        await invoke(wallNames[1], '#dispatchOnce', { key: 'after-stop', value: 'click' });
        await expect
            .poll(async () => (await invoke(wallNames[1], '#public')).clicks, { timeout: 15000 })
            .toBe(2);
        expect((await tree()).commit).toBe(second.commit);
        expect((await (await page.request.get(main + 'tree')).json()).commit).toBe(starting.commit);
    } finally {
        await walls.deleteMany({ _id: { $in: wallIds } });
        await db.close();
        await rm(root, { recursive: true, force: true });
    }
});

test('custom renderer reviews the default stage before publishing and withdrawing', async ({
    page
}) => {
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !/^\/vizzy_ui_disposable_[a-f0-9]{32}$/.test(uri.pathname),
        'Requires a disposable installation'
    );
    const id = readHarnessManifest().fixtures.customRenderProjectId;
    await page.goto('/quarry/projects/' + id);
    // Publish… in the Studio bar reviews the release's impact before publishing and before
    // unpublishing.
    const bar = page.getByRole('region', { name: 'Presentation' });
    const chooser = page.getByRole('dialog', { name: /^Publish / });
    const impact = (action: string) =>
        page.waitForResponse((r) =>
            r.url().includes('/workspace/impact?stage=main&action=' + action)
        );

    const published = impact('publish');
    await bar.getByRole('button', { name: 'Publish…', exact: true }).click();
    await expect(chooser).toContainText('Not in the Gallery yet');
    await chooser.getByRole('button', { name: 'Publish', exact: true }).click();
    expect((await published).ok()).toBe(true);
    await expect(chooser).toBeHidden();

    const unpublished = impact('unpublish');
    await bar.getByRole('button', { name: 'Publish…', exact: true }).click();
    await expect(chooser).toContainText('In the Gallery: published');
    await chooser.getByRole('button', { name: 'Unpublish…' }).click();
    expect((await unpublished).ok()).toBe(true);
    await page
        .getByRole('alertdialog', { name: /^Unpublish / })
        .getByRole('button', { name: 'Unpublish', exact: true })
        .click();
    await expect(chooser).toBeHidden();

    await bar.getByRole('button', { name: 'Publish…', exact: true }).click();
    await expect(chooser).toContainText('Not in the Gallery yet');
});

test('an administrator can re-encode a retained original once without replacing the existing MP4', async ({
    page
}) => {
    test.setTimeout(150000);
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Disposable workspace only'
    );
    const project = readHarnessManifest().fixtures.workspaceRelease!.project;
    const mongo = await MongoClient.connect(uri.href);
    const assets = mongo.db().collection('assets'),
        jobs = mongo.db().collection('jobs');
    try {
        await page.goto('/quarry/projects/' + project + '/media');
        await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
        await expect(page.getByAltText('Code for uploading from a phone')).toBeVisible();
        await page.getByRole('switch', { name: /Keep video originals/ }).check();
        await page
            .getByRole('dialog')
            .locator('input[type=file]')
            .setInputFiles(join(process.cwd(), 'tooling/development/media/wave.webm'));
        const find = () =>
            assets.findOne({
                projectId: new ObjectId(project),
                name: 'wave.webm',
                'videoOriginal.file': { $exists: true },
                mediaProcessing: { $ne: true }
            });
        await expect.poll(find, { timeout: 60000 }).toBeTruthy();
        const original = (await find())!;
        const job = await jobs.findOne({
            'payload.sourceFilename': original.videoOriginal.file,
            status: 'completed'
        });
        expect(job).toBeTruthy();
        await page.goto('/admin/processing?job=' + job!._id);
        const run = async () => {
            await page.getByRole('button', { name: 'Re-encode copy', exact: true }).click();
            await page
                .getByRole('alertdialog')
                .getByRole('button', { name: 'Re-encode copy' })
                .click();
        };
        await run();
        await expect(page.getByText(/Queued a separate library copy/)).toBeVisible();
        const lookup = { projectId: original.projectId, name: 'wave.webm (re-encoded)' };
        await expect
            .poll(
                () =>
                    assets.findOne({
                        ...lookup,
                        mediaProcessing: { $ne: true },
                        mediaFailed: { $ne: true },
                        size: { $gt: 0 }
                    }),
                { timeout: 60000 }
            )
            .toBeTruthy();
        expect((await assets.findOne(lookup))?.url).not.toBe(original.url);
        expect((await find())?.url).toBe(original.url);
        await run();
        await expect(page.getByText(/already exists for this encoding profile/)).toBeVisible();
        expect(await assets.countDocuments(lookup)).toBe(1);
    } finally {
        await mongo.close();
    }
});

test('Runtime separates canvas-only, missing code and unavailable presentation revisions', async ({
    page
}) => {
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Disposable runtime fixtures only'
    );
    const project = readHarnessManifest().fixtures.workspaceRelease!.project;
    const client = await MongoClient.connect(uri.href);
    const commits = client.db().collection('commits');
    const bindings = client.db().collection('walls');
    const ids = [new ObjectId(), new ObjectId(), new ObjectId()];
    const walls = ids.map((id) => ({
        _id: new ObjectId(),
        _version: 2,
        wallId: 'diagnosis-' + id.toHexString(),
        boundSource: 'gallery',
        boundProjectId: project,
        boundCommitId: id.toHexString()
    }));
    try {
        const fixture = {
            projectId: new ObjectId(project),
            _version: 3,
            stageId: 'main',
            isMutableHead: false,
            isAutoSave: false,
            createdAt: Date.now(),
            content: { slides: [] }
        };
        await commits.insertMany([
            { ...fixture, _id: ids[0] },
            { ...fixture, _id: ids[1], releaseArtifact: 'a'.repeat(64) }
        ]);
        await bindings.insertMany(walls);
        await page.goto('/quarry/projects/' + project + '/run');
        // Run names each revision problem in a notice with its release (S17); a canvas-only
        // revision has no problem, so it gets no notice.
        const notice = (index: number) =>
            page.getByRole('alert').filter({ hasText: ids[index].toHexString().slice(-8) });
        await expect(notice(1)).toContainText('Missing code release');
        await expect(notice(2)).toContainText('Presentation revision unavailable');
        await expect(notice(0)).toHaveCount(0);
        await page.getByRole('tab', { name: /^Walls/ }).click();
        for (const wall of walls)
            await expect(page.getByRole('row').filter({ hasText: wall.wallId })).toContainText(
                wall.boundCommitId.slice(-8)
            );
    } finally {
        await bindings.deleteMany({ _id: { $in: walls.map((w) => w._id) } });
        await commits.deleteMany({ _id: { $in: ids.slice(0, 2) } });
        await client.close();
    }
});
