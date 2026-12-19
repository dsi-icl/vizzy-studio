import { expect, test, type Locator } from 'playwright/test';

import { waitForGalleryReady, actorStorageState } from '../support/harness';

async function fits(control: Locator) {
    await expect(control).toBeVisible();
    await expect
        .poll(() =>
            control.evaluate((node) => {
                const box = node.getBoundingClientRect();
                return (
                    box.left >= -1 && box.right <= innerWidth + 1 && box.width > 0 && box.height > 0
                );
            })
        )
        .toBe(true);
}

for (const width of [390, 1280]) {
    test(
        'Gallery keyboard preview and dismissal at ' + width + 'px @cross-browser',
        async ({ page }) => {
            await page.setViewportSize({ width, height: 844 });
            await page.goto('/gallery');
            await waitForGalleryReady(page);
            const card = page.getByRole('button', { name: /Harness Public Project/ }).first();
            await fits(card);
            await card.focus();
            await page.keyboard.press('Enter');
            const dialog = page.getByRole('dialog');
            await expect(dialog).toBeVisible();
            await expect(
                dialog.getByText('Harness Public Project', { exact: true }).first()
            ).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(dialog).toBeHidden();
            await expect(card).toBeFocused();
        }
    );
}
test.describe('Project dashboard', () => {
    test.use({ storageState: actorStorageState('user_editor') });
    test('Search, clear and open the creation form with a keyboard @cross-browser', async ({
        page,
        browserName,
        baseURL
    }) => {
        test.skip(
            browserName === 'webkit' && Boolean(baseURL?.startsWith('http:')),
            'WebKit needs HTTPS for the production Secure session cookie. Run this case against the TLS harness.'
        );
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.goto('/quarry');
        const search = page.getByLabel('Search projects');
        await fits(search);
        await expect(async () => {
            await search.fill('absent-project-58209');
            await expect(page.getByText('No projects match')).toBeVisible({ timeout: 1000 });
        }).toPass({ timeout: 10000 });
        await search.fill('Harness Rendering');
        await expect(page.getByText('Harness Rendering Project', { exact: true })).toBeVisible();
        await expect(page.getByText('Harness Editor Project', { exact: true })).toBeHidden();
        await search.clear();
        await expect(page.getByText('Harness Editor Project', { exact: true })).toBeVisible();
        const create = page.getByRole('button', { name: 'New project' });
        await fits(create);
        await create.press('Enter');
        await expect(page).toHaveURL('/quarry/projects/new');
        // Only the name is required; the other labels end with Optional.
        for (const field of [/^Name$/, /^Organisation/, /^Description/])
            await fits(page.getByLabel(field));
        await fits(page.getByRole('button', { name: 'Create project' }));
        await page.goBack();
        await expect(search).toBeVisible();
    });
});
