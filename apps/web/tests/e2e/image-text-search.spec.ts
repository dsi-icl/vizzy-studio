import { Buffer } from 'node:buffer';

import { expect, test, type Page } from 'playwright/test';

import {
    actorStorageState,
    readHarnessManifest,
    saveVersion,
    waitForCanvasReady
} from '../support/harness';

// Recognisable words that no seeded slide, layer or asset name contains.
const POSTER_TEXT = 'Glacier Observatory';

// Draw with the browser's own canvas so the fixtures need no image tooling.
async function renderImage(page: Page, width: number, height: number, text: string) {
    const dataUrl = await page.evaluate(
        ({ width, height, text }) => {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Canvas 2D is unavailable');
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, width, height);
            context.fillStyle = '#000000';
            context.font = 'bold 240px sans-serif';
            context.textBaseline = 'middle';
            context.fillText(text, 120, height / 2);
            return canvas.toDataURL('image/png');
        },
        { width, height, text }
    );
    return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
}

async function placedImageUrl(page: Page) {
    return page.evaluate(() => {
        const store = (
            window as Window & {
                __EDITOR_STORE__?: {
                    getState: () => {
                        layers: Map<number, { type: string; url?: string; isUploading?: boolean }>;
                    };
                };
            }
        ).__EDITOR_STORE__;
        if (!store) throw new Error('Editor store was not ready');
        const layer = [...store.getState().layers.values()].find(
            (candidate) => candidate.type === 'image' && !candidate.isUploading
        );
        return layer?.url ?? null;
    });
}

test.use({ storageState: actorStorageState('user_editor') });

// The harness serves the production build under Bun, so the media worker's OCR queue loads
// .output/server/library-ocr beside the real server entry point.
test('reads text from an uploaded image on a slide and finds it in the staff library', async ({
    browser,
    page
}) => {
    test.setTimeout(180_000);
    const manifest = readHarnessManifest();
    const { mediaProjectId, mediaCommitId, mediaSlideId } = manifest.fixtures;
    const run = Date.now().toString(36);
    const imageName = `image-text-${run}.png`;
    const stripName = `image-text-strip-${run}.png`;

    await page.goto(`/quarry/editor/${mediaProjectId}/${mediaCommitId}/${mediaSlideId}`);
    await expect(page.getByText('Loading slide...')).toBeHidden();
    await waitForCanvasReady(page, '#slate canvas');
    // Retries and other media tests share this project. Start from an empty saved slide so
    // only this upload can produce the match.
    const removed = await page.evaluate(() => {
        const store = (
            window as Window & {
                __EDITOR_STORE__?: {
                    getState: () => {
                        layers: Map<number, { numericId: number }>;
                        removeLayer: (numericId: number) => void;
                    };
                };
            }
        ).__EDITOR_STORE__;
        if (!store) throw new Error('Editor store was not ready');
        const state = store.getState();
        const ids = [...state.layers.values()].map((layer) => layer.numericId);
        for (const id of ids) state.removeLayer(id);
        return ids.length;
    });
    const unsaved = page.getByText('Shared draft saved · not a version yet');
    if (removed) {
        await expect(unsaved).toBeVisible({ timeout: 15_000 });
        await saveVersion(page);
        await expect(unsaved).toBeHidden({ timeout: 15_000 });
    }

    await page.getByRole('tab', { name: 'Media' }).click();
    const media = page.getByRole('tabpanel', { name: 'Media' });
    await media
        .getByRole('button', { name: /^(Upload|Drop files or click to upload)$/ })
        .first()
        .click();
    const upload = page.getByRole('dialog', { name: 'Upload media' });
    // The phone code appears once the upload grant exists.
    await expect(upload.getByAltText('Code for uploading from a phone')).toBeVisible();
    // A phone photo is over the OCR pixel limit, so its text is read from its 3200 px
    // variant. The strip's long edge is over the limit at every stored size.
    await upload.locator('input[type="file"]').setInputFiles([
        {
            name: imageName,
            mimeType: 'image/png',
            buffer: await renderImage(page, 4032, 3024, POSTER_TEXT)
        },
        { name: stripName, mimeType: 'image/png', buffer: await renderImage(page, 40, 6000, '') }
    ]);
    // A quick transfer can clear its row before the check sees it. Wait for the library tiles,
    // which the open dialog hides from the accessibility tree.
    await expect(media.locator(`img[alt="${imageName}"]`)).toBeAttached({ timeout: 45_000 });
    await expect(media.locator(`img[alt="${stripName}"]`)).toBeAttached({ timeout: 45_000 });
    if (await upload.isVisible()) await page.keyboard.press('Escape');
    await expect(upload).toBeHidden();
    // Clicking a library tile places the image on the open slide.
    await media.getByRole('img', { name: imageName, exact: true }).click();
    await expect.poll(() => placedImageUrl(page)).toMatch(/\/api\/assets\/.+\.png$/);
    // The staff library searches saved versions, not the live shared draft.
    await saveVersion(page);
    await expect(unsaved).toBeHidden({ timeout: 15_000 });

    const staff = await browser.newContext({ storageState: actorStorageState('user_admin') });
    try {
        const admin = await staff.newPage();
        // The snippet is shown only for an image-text match on a placed image.
        const hit = admin
            .getByRole('row', { name: /Harness Media Project/ })
            .getByRole('button', { name: /^Image text · / });
        // Recognition runs in the media worker after the upload has finished. Load the page
        // afresh each time so an earlier empty result is not reused from the query cache.
        await expect(async () => {
            await admin.goto('/admin/projects');
            await admin.getByLabel('Search in').selectOption('images');
            await admin.getByLabel('Search projects').fill('Observatory');
            await expect(hit).toBeVisible({ timeout: 5_000 });
        }).toPass({ timeout: 90_000, intervals: [2_000, 5_000] });
        await expect(hit).toContainText('Media workflow');
        await expect(hit).toContainText(POSTER_TEXT);
        await expect(hit.locator('mark')).toHaveText('Observatory');

        // An image with no size small enough to read is skipped, and the Processing page says why.
        const skipped = admin.getByRole('row').filter({ hasText: stripName });
        await expect(async () => {
            await admin.goto('/admin/processing');
            await admin.getByLabel('Job type').selectOption('recognize_image_text');
            await expect(skipped).toContainText('Skipped: Too large to read text from', {
                timeout: 5_000
            });
        }).toPass({ timeout: 90_000, intervals: [2_000, 5_000] });
    } finally {
        await staff.close();
    }
});
