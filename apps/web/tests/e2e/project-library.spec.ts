import { expect, test } from 'playwright/test';

import { actorStorageState } from '../support/harness';

test.describe('project library pilot', () => {
    test.use({ storageState: actorStorageState('user_admin') });
    test('organise matching projects without changing their metadata', async ({ page }) => {
        const name = 'Pilot collection ' + Date.now();
        await page.goto('/admin/projects');
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const dialog = page.getByRole('dialog');
        await expect(page.getByLabel('Select this page')).toBeEnabled({ timeout: 20000 });
        await button('New collection').click();
        await dialog.getByLabel('Name').fill(name);
        await button('Save').click();
        await expect(button(name)).toBeVisible();
        try {
            await page.getByLabel('Search projects').fill('Harness Public Project');
            await expect(page.locator('tbody tr')).toHaveCount(1);
            await page.getByLabel('Select this page').check();
            await button('Collections').click();
            await dialog.locator('select').selectOption({ label: name });
            await button('Preview changes').click();
            await dialog.getByRole('button', { name: /Apply to 1 project/ }).click();
            await expect(dialog).toContainText('1 updated');
            await button('Done').click();
            await button('Reset filters').click();
            await button(name).click();
            await expect(page.locator('tbody tr')).toHaveCount(1);
            await button('Harness Public Project').click();
            await expect(dialog).toContainText(name);
            await button('Close project').click();
        } finally {
            await page.keyboard.press('Escape');
            await button('Manage ' + name).click();
            await button('Remove…').click();
            await button('Confirm removal').click();
            await expect(button(name)).toHaveCount(0);
        }
    });
});
test.describe('regular user', () => {
    test.use({ storageState: actorStorageState('user_editor') });
    test('keeps the existing Quarry library', async ({ page }) => {
        await page.goto('/admin/projects');
        await expect(page).toHaveURL(/\/quarry\/?$/);
        await expect(page.getByPlaceholder('Search projects...')).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Project library' })).toHaveCount(0);
    });
});
