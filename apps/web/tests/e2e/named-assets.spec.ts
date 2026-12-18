import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { expect, test } from 'playwright/test';

import { makeUniqueMediaLayerName } from '../../src/lib/mediaUtils';
import { layerRow, saveVersion } from '../support/harness';

interface SeedManifest {
    fixtures: {
        privateProjectId: string;
        privateCommitId: string;
        privateSlideId: string;
    };
}

function readManifest(): SeedManifest {
    const filePath = resolve(process.cwd(), 'apps/web/tests/.fixtures/seed-manifest.json');
    return JSON.parse(readFileSync(filePath, 'utf8')) as SeedManifest;
}

test.describe('media layer naming', () => {
    test('strips only the final file extension', () => {
        expect(makeUniqueMediaLayerName(' Launch.Final.PNG ', [])).toBe('Launch.Final');
        expect(makeUniqueMediaLayerName('README', [])).toBe('README');
        expect(makeUniqueMediaLayerName('.gitignore', [])).toBe('.gitignore');
    });

    test('compares against visible legacy labels', () => {
        expect(makeUniqueMediaLayerName('Image.png', [{ type: 'image' }])).toBe('Image 1');
        expect(makeUniqueMediaLayerName('Video.mp4', [{ type: 'video' }])).toBe('Video 1');
    });

    test('normalizes case and uses the first available suffix', () => {
        expect(
            makeUniqueMediaLayerName('photo.JPG', [
                { type: 'image', name: 'Photo' },
                { type: 'image', name: 'photo 1' },
                { type: 'image', name: 'PHOTO 2' }
            ])
        ).toBe('photo 3');
        expect(
            makeUniqueMediaLayerName('Still.png', [
                { type: 'image', name: 'Still' },
                { type: 'image', name: 'Still 2' }
            ])
        ).toBe('Still 1');
    });
});

test.describe('media asset persistence', () => {
    test.use({ storageState: 'apps/web/tests/.auth/user_editor.json' });

    test('project folders group uploads without moving the media file', async ({ page }) => {
        const { privateProjectId } = readManifest().fixtures;
        const name = 'Folder-' + randomUUID() + '.png';
        await page.goto('/quarry/projects/' + privateProjectId + '/media');
        await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
        await expect(page.getByAltText('Code for uploading from a phone')).toBeVisible();
        await page
            .getByRole('dialog')
            .locator('input[type=file]')
            .setInputFiles({
                name,
                mimeType: 'image/png',
                buffer: readFileSync(resolve(process.cwd(), 'apps/web/public/favicon-96x96.png'))
            });
        await expect(
            page
                .getByText('Transfer complete. Check Media for processing status.', { exact: true })
                .first()
        ).toBeVisible({
            timeout: 30000
        });
        await page.keyboard.press('Escape');
        // Media files move between folders from their More menu; the Folders list filters them.
        const more = page.getByRole('button', { name: 'More for ' + name });
        const tile = page.getByRole('listitem').filter({ has: more });
        const folders = page.getByRole('navigation', { name: 'Folders' });
        const show = (folder: string) =>
            folders.getByRole('button', { name: new RegExp('^' + folder + ' \\d+$') }).click();
        const season = 'Season-' + randomUUID().slice(0, 8);
        const summer = 'Summer-' + randomUUID().slice(0, 8);
        const move = async (target: string, shown: string, inside?: string) => {
            await more.click();
            await page.getByRole('menuitem', { name: 'Move to folder…' }).click();
            const dialog = page.getByRole('dialog', { name: 'Move to folder' });
            const find = dialog.getByLabel('Find or name a folder');
            await find.fill(target);
            if (inside) {
                await dialog.getByLabel('Inside').click();
                await page.getByRole('option', { name: inside, exact: true }).click();
            }
            await find.press('Enter');
            await expect(dialog).toHaveCount(0);
            await expect(page.getByText('1 file moved to ' + shown, { exact: true })).toBeVisible();
        };
        await expect(more).toBeVisible();
        const src = await tile.locator('img').first().getAttribute('src');
        expect(src).toBeTruthy();
        await move(season, season);
        await move(summer, season + ' / ' + summer, season);
        await page.reload();
        await show(season);
        await expect(more).toBeVisible();
        await show('Unfiled');
        await expect(more).toHaveCount(0);
        await show(summer);
        await expect(tile.locator('img').first()).toHaveAttribute('src', src!);
        await move('Unfiled', 'Unfiled');
        await show('Unfiled');
        await expect(more).toBeVisible();
    });
    test('local SDK reads a linked upload and Git data in the same sandbox', async ({ page }) => {
        const { privateProjectId } = readManifest().fixtures;
        const project = '/quarry/projects/' + privateProjectId;
        const name = 'Preview-' + randomUUID() + '.png';
        await page.goto(project + '/media');
        await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
        await expect(page.getByAltText('Code for uploading from a phone')).toBeVisible();
        await page
            .getByRole('dialog')
            .locator('input[type=file]')
            .setInputFiles({
                name,
                mimeType: 'image/png',
                buffer: readFileSync(resolve(process.cwd(), 'apps/web/public/favicon-96x96.png'))
            });
        await expect(
            page
                .getByText('Transfer complete. Check Media for processing status.', { exact: true })
                .first()
        ).toBeVisible({
            timeout: 30000
        });
        await page.keyboard.press('Escape');
        await page.goto(project + '/source');
        // Linked media needs the project's code: a starter project makes its first version first.
        const linked = page.getByRole('button', { name: 'Linked media' });
        const start = page.getByRole('button', { name: 'Edit in Studio' });
        await expect(linked.or(start)).toBeVisible();
        if (await start.isVisible()) await start.click();
        await linked.click();
        const field = page.getByLabel('Project upload');
        const path = 'test/' + randomUUID();
        await page.getByLabel('Library path').fill(path);
        const option = field.locator('option').filter({ hasText: name });
        await expect(option).toHaveCount(1);
        await field.selectOption((await option.getAttribute('value'))!);
        await page.getByRole('button', { name: 'Link asset' }).click();
        const prepare = page.getByRole('button', { name: 'Prepare preview' });
        await expect(prepare).toBeVisible();
        const dir = await mkdtemp(resolve(tmpdir(), 'vizzy-library-'));
        const file = resolve(dir, 'project/screen.tsx');
        await mkdir(resolve(dir, 'project'));
        await mkdir(resolve(dir, 'assets'));
        await writeFile(resolve(dir, 'assets/data.json'), '{"ok":true}');
        await writeFile(
            file,
            `import {asset,Asset,h} from '@dsi-icl/vizzy-sdk';
            export default async()=>{
                const file=await asset('library/${path}');
                const data=await asset('assets/data.json');
                if(file.name!=='${name}'||file.width!==96||!(await data.json()).ok||data.variants.length)throw Error('metadata');
                if(!Object.isFrozen(file.variants)||file.mimeType!=='image/png')throw Error('metadata');
                if(file.variants.length){
                    const small=file.variants[0];
                    if(small.width!==50||small.height!==50||small.mimeType!=='image/webp')throw Error('variant metadata');
                    if(await file.url({width:40})!==await small.url())throw Error('variant choice');
                    const thumb=new Image();thumb.src=await small.url();await thumb.decode();
                    if(thumb.naturalWidth!==50||small.size!==(await small.arrayBuffer()).byteLength)throw Error('variant content');
                }
                const img=new Image(); img.src=await file.url({original:true});await img.decode();
                if(img.naturalWidth!==96)throw Error('decode');
                return <main>Linked {file.width} <Asset src="library/${path}" alt="Resolved" /></main>;
            }`
        );
        const child = spawn('bun', ['packages/sdk/playground.ts', file], { windowsHide: true });
        try {
            const [chunk] = await once(child.stdout, 'data');
            const url = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
            expect(url).toBeTruthy();
            await prepare.click();
            await page.getByLabel('Local preview URL').fill(url!);
            const pending = page.waitForEvent('popup');
            await page.getByRole('button', { name: 'Open local preview' }).click();
            const local = await pending;
            try {
                const frame = local.locator('#wall iframe').first().contentFrame();
                await expect(frame.getByText('Linked 96')).toBeVisible();
                await expect
                    .poll(() =>
                        frame
                            .getByAltText('Resolved')
                            .evaluate((img: HTMLImageElement) => img.naturalWidth)
                    )
                    .toBeGreaterThan(0);
            } finally {
                await local.close();
            }
        } finally {
            child.kill();
            await rm(dir, { force: true, recursive: true });
            const row = page.getByRole('button', { name: 'library/' + path }).locator('..');
            await row.getByRole('button', { name: 'Unlink' }).click();
            await expect(row).toHaveCount(0);
        }
    });
    test('media filename label survives upload, save, and reload', async ({ page }) => {
        const { privateProjectId, privateCommitId, privateSlideId } = readManifest().fixtures;
        const layerLabel = `Named.Asset.${randomUUID()}`;
        const originalFilename = `${layerLabel}.PNG`;
        const image = readFileSync(resolve(process.cwd(), 'apps/web/public/favicon-96x96.png'));
        await page.goto(`/quarry/editor/${privateProjectId}/${privateCommitId}/${privateSlideId}`);
        await expect(page.getByRole('tab', { name: 'Layers' })).toBeVisible();
        await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(
            'Harness Private Project'
        );

        // Media files are uploaded in the inspector's Media tab, then placed by clicking them.
        await page.getByRole('tab', { name: 'Media' }).click();
        const media = page.getByRole('tabpanel', { name: 'Media' });
        await media
            .getByRole('button', { name: /^(Upload|Drop files or click to upload)$/ })
            .first()
            .click();
        const dialog = page.getByRole('dialog', { name: 'Upload media' });
        // The phone code shows once the dialog has its upload link.
        await expect(dialog.getByAltText('Code for uploading from a phone')).toBeVisible();
        await dialog.locator('input[type="file"]').setInputFiles({
            name: originalFilename,
            mimeType: 'image/png',
            buffer: image
        });
        await expect(dialog.getByText(/^(Ready|Transferred.*)$/)).toBeVisible({ timeout: 45_000 });
        await page.keyboard.press('Escape');
        const tile = media.getByTitle(originalFilename, { exact: true });
        await expect(tile).toBeVisible({ timeout: 45_000 });
        await tile.click();
        await expect(await layerRow(page, layerLabel)).toBeVisible();

        await saveVersion(page);
        await expect(page.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible();

        await page.reload();
        await expect(await layerRow(page, layerLabel)).toBeVisible();
        await page.getByRole('tab', { name: 'Media' }).click();
        await expect(media.getByTitle(originalFilename, { exact: true })).toBeVisible();
    });

    test('closing the dialog keeps uploads running until one file is canceled', async ({
        page
    }) => {
        test.setTimeout(90_000);
        const { privateProjectId, privateCommitId, privateSlideId } = readManifest().fixtures;
        const keepName = `keep-${randomUUID()}.png`;
        const cancelName = `cancel-${randomUUID()}.png`;
        const keepImage = readFileSync(resolve(process.cwd(), 'apps/web/public/favicon-96x96.png'));
        const cancelImage = readFileSync(
            resolve(process.cwd(), 'apps/web/public/apple-touch-icon.png')
        );
        let signalKeepStarted!: () => void;
        let signalCancelStarted!: () => void;
        let releaseKeep!: () => void;
        let releaseCancel!: () => void;
        const keepStarted = new Promise<void>((resolve) => (signalKeepStarted = resolve));
        const cancelStarted = new Promise<void>((resolve) => (signalCancelStarted = resolve));
        const keepCanContinue = new Promise<void>((resolve) => (releaseKeep = resolve));
        const cancelCanContinue = new Promise<void>((resolve) => (releaseCancel = resolve));
        let cancelUploadUrl: string | undefined;

        await page.route('**/api/uploads/**', async (route) => {
            if (route.request().method() !== 'PATCH') {
                await route.continue();
                return;
            }
            const bytes = route.request().postDataBuffer()?.byteLength;
            if (bytes === keepImage.byteLength) {
                signalKeepStarted();
                await keepCanContinue;
                await route.continue().catch(() => {});
            } else if (bytes === cancelImage.byteLength) {
                cancelUploadUrl = route.request().url();
                signalCancelStarted();
                await cancelCanContinue;
                await route.continue().catch(() => {});
            } else {
                await route.continue();
            }
        });

        await page.goto(`/quarry/editor/${privateProjectId}/${privateCommitId}/${privateSlideId}`);
        await page.getByRole('tab', { name: 'Media' }).click();
        const uploadTrigger = page
            .getByRole('tabpanel', { name: 'Media' })
            .getByRole('button', { name: 'Upload', exact: true })
            .or(page.getByRole('button', { name: 'Drop files or click to upload' }))
            .first();
        await uploadTrigger.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByAltText('Code for uploading from a phone')).toBeVisible();
        await dialog.locator('input[type="file"]').setInputFiles([
            { name: keepName, mimeType: 'image/png', buffer: keepImage },
            { name: cancelName, mimeType: 'image/png', buffer: cancelImage }
        ]);

        try {
            await Promise.all([keepStarted, cancelStarted]);
            await page.keyboard.press('Escape');
            await expect(dialog).toBeHidden();
            await uploadTrigger.click();
            const termination = page.waitForResponse(
                (response) =>
                    response.request().method() === 'DELETE' && response.url() === cancelUploadUrl,
                { timeout: 15_000 }
            );
            await dialog.getByRole('button', { name: `Cancel upload of ${cancelName}` }).click();
            await expect(dialog.getByText('Cancelled', { exact: true })).toBeVisible();
            expect((await termination).status()).toBe(204);
        } finally {
            releaseCancel();
            releaseKeep();
        }

        await expect(dialog.getByText(/^(Ready|Transferred.*)$/)).toBeVisible({ timeout: 45_000 });
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-asset-id]').filter({ hasText: keepName })).toBeVisible();
        await expect(page.locator('[data-asset-id]').filter({ hasText: cancelName })).toHaveCount(
            0
        );
    });
});
