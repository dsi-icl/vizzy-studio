import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { MongoClient, ObjectId, type Document } from 'mongodb';
import { test, expect, type Page } from 'playwright/test';

import { createObjectStore } from '../../src/lib/assetStorage';
import { actorStorageState, installDeviceIdentity, readHarnessManifest } from '../support/harness';

// Read raw persisted state from the isolated Playwright database, independently of gateway caches.
function fixtureCollection<T extends Document = Document>(db: import('mongodb').Db, name: string) {
    if (!db.databaseName.startsWith('vizzy_ui_disposable_'))
        throw new Error('Expected disposable harness');
    // oxlint-disable-next-line repo/no-direct-db-collection -- Playwright has no in-process gateway.
    return db.collection<T>(name);
}

// Publish… on Versions lists the stage's versions; one with programs opens the release review.
async function reviewVersion(page: Page, project: string, version: RegExp) {
    await page.goto('/quarry/projects/' + project + '/versions');
    const chooser = page.getByRole('dialog', { name: /^Publish / });
    const reviewing = page.getByRole('dialog', { name: /^Review and publish/ });
    // The server-rendered button can precede hydration. Retry only opening the dialogs.
    await expect(async () => {
        if (!(await reviewing.isVisible())) {
            if (!(await chooser.isVisible()))
                await page
                    .getByRole('region', { name: 'Releases' })
                    .getByRole('button', { name: 'Publish…', exact: true })
                    .first()
                    .click({ timeout: 1500 });
            await chooser.getByRole('radio', { name: version }).check({ timeout: 1500 });
            await chooser
                .getByRole('button', { name: 'Review and publish…' })
                .click({ timeout: 1500 });
        }
        await expect(reviewing).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 12000 });
}

test.use({ storageState: actorStorageState('user_admin') });
test('review keeps a background alive, previews on a test wall and restores its prior binding', async ({
    page,
    browser
}) => {
    test.setTimeout(90000);
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        !['127.0.0.1', 'localhost'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Requires local disposable MongoDB harness'
    );
    const manifest = readHarnessManifest();
    const project = manifest.fixtures.convergenceProjectId;
    const connection = await MongoClient.connect(uri.href);
    const db = connection.db(),
        commit = new ObjectId(),
        id = commit.toHexString(),
        wall = manifest.fixtures.wallId;
    const screen = await browser.newContext({ baseURL: manifest.baseUrl });
    // A fixed, prebuilt browser fixture exercises pinned playback even on hosts without a Linux compiler.
    const sdk = readFileSync('packages/sdk/index.js', 'utf8').replaceAll(/^export /gm, '');
    const code =
        sdk +
        "\nlet calls=0;onSlideChange(({current})=>{document.body.textContent=current.cue+' '+(++calls)})";
    const source = 'a'.repeat(40);
    const bundle = Buffer.from(
        JSON.stringify({
            sdk: 1,
            commit: source,
            configVersion: 0,
            schedules: {},
            programs: [{ kind: 'slide', name: 'Atlas', code }]
        })
    );
    const hash = createHash('sha256').update(bundle).digest('hex');
    const key = 'workspaces/' + project + '/objects/' + hash;
    const objects = fixtureCollection<Document & { _id: string }>(db, 'workspaceObjects');
    const releases = fixtureCollection<Document & { _id: string }>(db, 'workspaceReleases');
    const marker = 'Preview ' + id;
    const initial = await fixtureCollection(db, 'walls').findOne({ wallId: wall });
    try {
        const storage = createObjectStore(process.env);
        if (storage) await storage.put(key, new Blob([new Uint8Array(bundle)]));
        else
            await objects.updateOne(
                { _id: key },
                { $setOnInsert: { data: bundle.toString('base64') } },
                { upsert: true }
            );
        await fixtureCollection(db, 'commits').insertOne({
            _id: commit,
            stageId: 'main',
            projectId: new ObjectId(project),
            message: marker,
            isMutableHead: false,
            isAutoSave: false,
            createdAt: Date.now(),
            _version: 3,
            content: {
                slides: ['Europe', 'London'].map((cue, order) => ({
                    id: cue,
                    name: cue,
                    order,
                    program: { kind: 'slide', name: 'Atlas', cue },
                    layers: []
                }))
            }
        });
        await releases.insertOne({
            _id: id,
            project,
            stage: 'main',
            source,
            configVersion: 0,
            artifact: hash,
            tasks: [],
            backend: false,
            created: new Date()
        });
        await installDeviceIdentity(screen, {
            kind: 'wall',
            device: manifest.devices.dev_wall_active,
            wallId: wall
        });
        const wallPage = await screen.newPage();
        await wallPage.goto('/wall?w=' + wall + '&c=0&r=0');
        await reviewVersion(page, project, new RegExp(marker));
        const guest = page.frameLocator('iframe[title="slide/Atlas"]').locator('body');
        await expect(guest).toHaveText('Europe 1', { timeout: 15000 });
        await page.getByRole('button', { name: /2 · London/ }).click();
        await expect(guest).toHaveText('London 2');
        await page.getByLabel('Preview wall').selectOption(wall);
        page.once('dialog', (dialog) => dialog.accept());
        await page.getByRole('button', { name: 'Preview selected slide on wall' }).click();
        await expect(
            wallPage.frameLocator('iframe[title="slide/Atlas"]').locator('body')
        ).toHaveText('London 1', { timeout: 15000 });
        await page.getByRole('button', { name: 'End wall preview' }).click();
        await expect
            .poll(
                async () =>
                    (await fixtureCollection(db, 'walls').findOne({ wallId: wall }))?.boundCommitId
            )
            .toBe(initial?.boundCommitId);
        await expect(wallPage.locator('iframe[title="slide/Atlas"]')).toHaveCount(0);
    } finally {
        await screen.close();
        if (
            (await fixtureCollection(db, 'walls').findOne({ wallId: wall }))?.boundCommitId !== id
        ) {
            await releases.deleteOne({ _id: id });
            await fixtureCollection(db, 'commits').deleteOne({ _id: commit });
        }
        await connection.close();
    }
});

test('author a background, review a Linux build and publish a frozen stage', async ({ page }) => {
    test.setTimeout(90000);
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        !['127.0.0.1', 'localhost'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Requires local disposable MongoDB harness'
    );
    const { fixtures } = readHarnessManifest();
    const project = fixtures.convergenceProjectId,
        commit = fixtures.convergenceCommitId;
    const api = '/api/projects/' + project + '/workspace/';
    const headers = { 'x-vizzy-workspace': '1' };
    const tree = await (await page.request.get(api + 'tree')).json();
    const name = 'Planet' + Date.now();
    const made = await page.request.put(api + 'files/slides/' + name + '/screen.tsx', {
        headers,
        data: {
            version: tree.version,
            text: [
                "import {defineElement,h,onSlideChange} from '@dsi-icl/vizzy-sdk'",
                "export const parameters = {title:{default:'City',label:'Destination'}} as const;",
                "export default defineElement(()=>{const el=<div/>;const canvas=document.createElement('canvas');const g=canvas.getContext('2d');g.fillStyle='#ab37d1';g.fillRect(0,0,300,150);onSlideChange(({current})=>{el.textContent=current.parameters.title+' '+current.cue});return <main>{canvas}{el}</main>})"
            ].join('\n')
        }
    });
    expect(made.ok()).toBe(true);
    const committed = await page.request.post(api + 'commits', {
        headers,
        data: { version: (await made.json()).version, message: 'Test slide release' }
    });
    expect(committed.ok()).toBe(true);
    const built = await page.request.post(api + 'builds', {
        headers,
        data: { version: (await committed.json()).version }
    });
    test.skip(built.status() === 503, 'Requires an isolated Linux build gateway');
    expect(built.ok(), await built.text()).toBe(true);
    await page.goto('/quarry/editor/' + project + '/' + commit + '/' + fixtures.convergenceSlideId);
    await expect(page.getByText('Editable harness layer', { exact: true })).toBeVisible();
    await page.getByRole('heading', { name: 'Slides', exact: true }).click();
    await page.getByRole('button', { name: 'Background', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Screen program').selectOption(name);
    await dialog.getByLabel('Slide cue').fill('London');
    await dialog.getByLabel('Destination').fill('Visit');
    await dialog.getByRole('button', { name: 'Apply background' }).click();
    const client = await MongoClient.connect(uri.href);
    const db = client.db();
    try {
        await expect
            .poll(
                async () =>
                    (await fixtureCollection(db, 'commits').findOne({ _id: new ObjectId(commit) }))
                        ?.content.slides[0].program?.cue
            )
            .toBe('London');
        const checkStill = async () => {
            await expect
                .poll(() =>
                    page
                        .locator('#slate .konvajs-content canvas')
                        .first()
                        .evaluate((el) => {
                            const canvas = el as HTMLCanvasElement;
                            return Array.from(
                                canvas.getContext('2d')!.getImageData(3, 3, 1, 1).data
                            );
                        })
                )
                .toEqual([171, 55, 209, 255]);
        };
        // Observe the automatic draft capture before requesting a manual still.
        await checkStill();
        await expect(page.locator('iframe[title="slide/' + name + '"]')).toHaveCount(0);
        await page.getByRole('button', { name: 'Preview background' }).click();
        await expect(
            page.frameLocator('iframe[title="slide/' + name + '"]').locator('canvas')
        ).toBeVisible();
        await page.getByRole('button', { name: 'Use preview still' }).click();
        await expect(page.getByRole('button', { name: 'Clear still' })).toBeVisible();
        await expect(page.locator('iframe[title="slide/' + name + '"]')).toHaveCount(0);
        await checkStill();
        await page.getByRole('button', { name: 'Clear still' }).click();
        // The main working copy carries the background; publishing it freezes a stage commit.
        await reviewVersion(page, project, /^Latest edits/);
        await expect(
            page.frameLocator('iframe[title="slide/' + name + '"]').locator('body')
        ).toHaveText('Visit London', { timeout: 20000 });
        await page.getByRole('button', { name: 'Pin and publish' }).click();
        await expect(dialog).toBeHidden({ timeout: 25000 });
        const published = (
            await fixtureCollection(db, 'projects').findOne({ _id: new ObjectId(project) })
        )?.stages[0].publishedCommitId;
        expect(String(published)).toMatch(/^[a-f0-9]{24}$/);
        expect(String(published)).not.toBe(commit);
        expect(
            (
                await fixtureCollection<Document & { _id: string }>(
                    db,
                    'workspaceReleases'
                ).findOne({ _id: String(published) })
            )?.artifact
        ).toEqual((await built.json()).hash);
        // A stale review must not publish a newer source tree or silently change a running release.
        const version = (await committed.json()).version;
        const edit = await page.request.put(api + 'files/shared/next.ts', {
            headers,
            data: { version, text: 'export const next = 1;' }
        });
        expect(edit.ok()).toBe(true);
        const stale = await page.request.post(api + 'freeze', {
            headers,
            data: { version, stageCommit: commit, contentRevision: 0 }
        });
        expect(stale.status()).toBe(409);
        const advance = await page.request.post(api + 'commits', {
            headers,
            data: { version: (await edit.json()).version, message: 'Later code' }
        });
        expect(advance.ok()).toBe(true);
        const later = await advance.json();
        const pinned = await page.request.post(api + 'review', {
            headers,
            data: { version: later.version, stageCommit: String(published) }
        });
        expect((await pinned.json()).source).toBe((await committed.json()).commit);
        // Unpublish… on the format's release row asks for confirmation before the release leaves.
        const release = page
            .getByRole('region', { name: 'Releases' })
            .getByRole('listitem')
            .filter({ has: page.getByRole('button', { name: 'Publish…', exact: true }) })
            .first();
        await release.getByRole('button', { name: 'Unpublish…', exact: true }).click();
        const confirm = page.getByRole('alertdialog', { name: /^Unpublish / });
        await confirm.getByRole('button', { name: 'Unpublish', exact: true }).click();
        await expect(confirm).toBeHidden();
        await expect(release.getByRole('button', { name: 'Unpublish…', exact: true })).toBeHidden();
        await expect
            .poll(
                async () =>
                    (
                        await fixtureCollection(db, 'projects').findOne({
                            _id: new ObjectId(project)
                        })
                    )?.stages[0].publishedCommitId ?? null
            )
            .toBeNull();
        await page.goto('/quarry/view/' + project + '/' + String(published));
        await page.getByRole('button', { name: 'Edit from this version' }).click();
        await expect(page).toHaveURL(/quarry\/editor\//, { timeout: 15000 });
        const branchId = page.url().split('/editor/')[1].split('/')[1];
        const fork = await fixtureCollection(db, 'commits').findOne({
            _id: new ObjectId(branchId)
        });
        expect(fork?.workspaceBranch).toMatch(/^[a-f0-9]{32}$/);
        const forkTree = await page.request.get(
            api + 'branches/' + fork?.workspaceBranch + '/tree'
        );
        expect((await forkTree.json()).commit).toBe((await committed.json()).commit);
        expect((await (await page.request.get(api + 'tree')).json()).commit).toBe(later.commit);
    } finally {
        await client.close();
    }
});
