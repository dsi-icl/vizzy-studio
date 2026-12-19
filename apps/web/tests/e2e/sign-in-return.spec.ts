import { expect, test } from 'playwright/test';

import { actorStorageState } from '../support/harness';

test('signing in is asked for with the page the person came from (PLT-06)', async ({ page }) => {
    await page.goto('/admin/walls');
    await expect(page).toHaveURL(/\/login\?redirect=(%2F|\/)admin(%2F|\/)walls$/);
});

test.describe('signed in', () => {
    test.use({ storageState: actorStorageState('user_editor') });
    test('sign-in returns to that page, and only to a page of this site', async ({ page }) => {
        await page.goto('/login?redirect=' + encodeURIComponent('/quarry/signage'));
        await expect(page).toHaveURL(/\/quarry\/signage$/);
        await page.goto('/login?redirect=' + encodeURIComponent('//evil.example/quarry'));
        await expect(page).toHaveURL(/localhost:\d+\/quarry$/);
    });
});
