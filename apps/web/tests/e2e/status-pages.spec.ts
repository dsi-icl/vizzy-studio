import { expect, test } from 'playwright/test';

import { actorStorageState } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });
test('the not-found page is drawn in the design system, inside the app frame (PLT-41)', async ({
    page
}) => {
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    const status = page.locator('[data-slot="status-page"]');
    await expect(status.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    await expect(status.getByText('404', { exact: true })).toBeVisible();
    await expect(status.getByRole('button', { name: 'Go back' })).toBeVisible();
    await expect(status.getByRole('link', { name: 'Home' })).toBeVisible();
    await expect(page.getByRole('banner')).toBeVisible();
});
