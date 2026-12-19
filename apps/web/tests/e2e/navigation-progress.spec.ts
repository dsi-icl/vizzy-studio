import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

test('a page change shows a progress bar while the next page loads', async ({ page }) => {
    const { privateProjectId } = readHarnessManifest().fixtures;
    await page.goto('/quarry');
    const card = page.getByRole('link', { name: /Harness Private Project/ }).first();
    await expect(card).toBeVisible();
    // Hold the next page's data so the change is slow enough to see.
    await page.route('**/_serverFn/**', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
    });
    await card.click();
    await expect(page.getByRole('progressbar', { name: 'Loading page' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(privateProjectId));
    await expect(page.getByRole('progressbar', { name: 'Loading page' })).toHaveCount(0, {
        timeout: 20_000
    });
});
