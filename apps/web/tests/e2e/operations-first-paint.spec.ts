import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

// Operations pages arrive with their heading and figures, so nothing is blank while scripts load.
test('Operations pages paint their heading and figures before scripts run', async ({ browser }) => {
    const manifest = readHarnessManifest();
    const context = await browser.newContext({
        baseURL: manifest.baseUrl,
        javaScriptEnabled: false,
        storageState: actorStorageState('user_admin')
    });
    try {
        const page = await context.newPage();
        await page.goto('/admin/projects');
        await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();

        await page.goto('/admin/media');
        await expect(
            page.getByRole('heading', { level: 1, name: 'Media and storage' })
        ).toBeVisible();
        await expect(page.getByText('…')).toHaveCount(0);
        await expect(page.getByText(/\d+ checked/)).toBeVisible();

        // Run (finding 51) names itself while what is running loads.
        await page.goto('/quarry/projects/' + manifest.fixtures.convergenceProjectId + '/run');
        await expect(page.getByRole('heading', { level: 1, name: 'Run' })).toBeVisible();
    } finally {
        await context.close();
    }
});
