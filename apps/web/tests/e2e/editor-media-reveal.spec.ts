import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, test, type Page } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

const image = readFileSync(resolve(process.cwd(), 'apps/web/public/favicon-96x96.png'));

/** The Media tab's folder button names the view it shows; it opens the folder list. */
function view(page: Page) {
    return page.getByRole('tabpanel', { name: 'Media' }).locator('button[aria-expanded]').first();
}

async function show(page: Page, folder: string) {
    const media = page.getByRole('tabpanel', { name: 'Media' });
    await view(page).click();
    await media.locator('li').getByRole('button', { name: folder, exact: true }).click();
    await view(page).click();
    await expect(view(page)).toHaveText(folder);
}

test('revealing a placed file keeps a view that lists it and opens its folder otherwise', async ({
    page
}) => {
    test.setTimeout(120_000);
    const { privateProjectId, privateCommitId, privateSlideId } = readHarnessManifest().fixtures;
    const id = randomUUID().slice(0, 8);
    const filed = `reveal-filed-${id}.png`;
    const loose = `reveal-loose-${id}.png`;
    const folder = `Reveal-${id}`;

    await page.goto(`/quarry/editor/${privateProjectId}/${privateCommitId}/${privateSlideId}`);
    await expect(page.getByText('Loading slide...')).toBeHidden();
    await page.getByRole('tab', { name: 'Media' }).click();
    const media = page.getByRole('tabpanel', { name: 'Media' });
    await media
        .getByRole('button', { name: /^(Upload|Drop files or click to upload)$/ })
        .first()
        .click();
    const dialog = page.getByRole('dialog', { name: 'Upload media' });
    await expect(dialog.getByAltText('Code for uploading from a phone')).toBeVisible();
    await dialog.locator('input[type="file"]').setInputFiles([
        { name: filed, mimeType: 'image/png', buffer: image },
        { name: loose, mimeType: 'image/png', buffer: image }
    ]);
    const tile = (name: string) => media.locator('[data-asset-id]').filter({ hasText: name });
    await expect(tile(filed)).toBeVisible({ timeout: 45_000 });
    await expect(tile(loose)).toBeVisible({ timeout: 45_000 });
    // The dialog closes itself once both have arrived.
    if (await dialog.isVisible()) await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // File one of them in its own folder.
    await tile(filed).hover();
    await media.getByRole('button', { name: `Move ${filed} to a folder`, exact: true }).click();
    const move = page.getByRole('dialog', { name: 'Move to folder' });
    await move.getByLabel('Find or name a folder').fill(folder);
    await move.getByLabel('Find or name a folder').press('Enter');
    await expect(move).toHaveCount(0);
    // The panel knows the folder: it lists the file there, and All media lists both again.
    await show(page, folder);
    await expect(tile(filed)).toBeVisible();
    await expect(tile(loose)).toHaveCount(0);
    await show(page, 'All media');
    await expect(tile(loose)).toBeVisible();

    // Place it: the selection's name tag then offers to show it in Media.
    await expect(view(page)).toHaveText('All media');
    await tile(filed).click();
    const reveal = page.getByRole('button', { name: /^Show reveal-filed-.* in Media$/ });
    await expect(reveal).toBeVisible({ timeout: 15_000 });

    // All media already lists it: the view and its other files stay; the file is focused. The
    // reveal has run once the file takes focus, so check that before the view.
    await reveal.focus();
    await expect(tile(filed)).not.toBeFocused();
    await reveal.click();
    await expect(tile(filed)).toBeFocused();
    await expect(view(page)).toHaveText('All media');
    await expect(tile(loose)).toBeVisible();
    await expect(tile(filed)).toBeInViewport();

    // Unfiled does not list it: the panel opens its folder.
    await show(page, 'Unfiled');
    await expect(tile(filed)).toHaveCount(0);
    await reveal.click();
    await expect(tile(filed)).toBeFocused();
    await expect(view(page)).toHaveText(folder);
    await expect(tile(loose)).toHaveCount(0);

    // Its own folder lists it: the view stays.
    await reveal.focus();
    await expect(tile(filed)).not.toBeFocused();
    await reveal.click();
    await expect(tile(filed)).toBeFocused();
    await expect(view(page)).toHaveText(folder);
});
