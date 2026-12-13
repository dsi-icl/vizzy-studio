import { expect, test } from 'playwright/test';

import { actorStorageState } from '../support/harness';

test.describe('project library pilot', () => {
    test.use({ storageState: actorStorageState('user_admin') });
    test('keeps the same admin shell when navigating from users to projects', async ({ page }) => {
        await page.goto('/admin/users');
        const email = page.getByPlaceholder('Search users by email');
        await expect(email).toBeVisible({ timeout: 20000 });
        await email.fill('editor@test.local');
        await expect(page.locator('tbody tr')).toHaveCount(1, { timeout: 15000 });
        const shell = page.locator('[data-admin-content]');
        const original = await shell.boundingBox();
        await page.getByRole('tab', { name: 'Projects', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Project library' })).toBeVisible({
            timeout: 15000
        });
        await expect(page.getByRole('button', { name: 'Manage labels' })).toBeVisible();
        expect(await shell.boundingBox()).toEqual(original);
        await expect(email).toHaveCount(0);
    });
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
    test('create, recolour, combine and remove labels', async ({ page }) => {
        const names = ['Review ' + Date.now(), 'Exhibit ' + Date.now()];
        await page.goto('/admin/projects');
        const b = (name: string) => page.getByRole('button', { name, exact: true });
        const dialog = page.getByRole('dialog');
        await expect(page.getByLabel('Select this page')).toBeEnabled({ timeout: 20000 });
        await b('Manage labels').click();
        for (const [index, name] of names.entries()) {
            await dialog.getByLabel('Label name').fill(name);
            await dialog.getByRole('radio', { name: index === 0 ? 'blue' : 'green' }).check();
            await b('Create label').click();
            await expect(dialog.getByRole('button', { name })).toBeVisible();
        }
        await dialog.getByRole('button', { name: names[0] }).click();
        await dialog.getByRole('radio', { name: 'purple' }).check();
        await b('Save changes').click();
        await expect(dialog.getByText('purple', { exact: true })).toBeVisible();
        await b('Close labels').click();
        await page.getByLabel('Select Harness Public Project', { exact: true }).check();
        await b('Labels').click();
        for (const name of names) await dialog.getByLabel(name).check();
        await b('Preview changes').click();
        await b('Apply to 1 project').click();
        await expect(dialog).toContainText('1 updated');
        await b('Done').click();
        for (const name of names)
            await page
                .getByRole('complementary')
                .getByRole('button', { name, exact: true })
                .click();
        await expect(page.locator('tbody tr')).toHaveCount(1);
        for (const name of names) await expect(page.locator('tbody tr')).toContainText(name);
        for (const name of names) {
            await b('Manage ' + name).click();
            await b('Remove…').click();
            await b('Confirm removal').click();
            await expect(dialog.getByRole('button', { name })).toHaveCount(0);
            await b('Close labels').click();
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
