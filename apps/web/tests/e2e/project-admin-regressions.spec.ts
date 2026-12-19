import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.describe('custom-render project navigation', () => {
    test.use({ storageState: actorStorageState('user_editor') });

    test('keeps asset management available while stage history stays hidden', async ({ page }) => {
        const { fixtures } = readHarnessManifest();
        await page.goto(`/quarry/projects/${fixtures.customRenderProjectId}`);

        await expect(page.getByRole('tab', { name: 'Assets' })).toBeVisible();
        await expect(page.getByRole('tab', { name: 'Stages' })).toHaveCount(0);
        await page.getByRole('tab', { name: 'Assets' }).click();
        await expect(page).toHaveURL(
            new RegExp(`/quarry/projects/${fixtures.customRenderProjectId}/assets$`)
        );
        await expect(page.getByRole('heading', { name: 'Project Media' })).toBeVisible();
        await page.getByText('Upload assets', { exact: true }).click();
        await expect(
            page.getByRole('dialog').getByText('Upload Assets', { exact: true })
        ).toBeVisible();
        await expect(page.getByRole('dialog').locator('input[type="file"]')).toHaveCount(1);
    });
});

test.describe('project scoped audits tab access control', () => {
    test.describe('non-privileged users should not see the audits tab', () => {
        test.use({ storageState: actorStorageState('user_editor') });

        test('hides the audits tab and blocks direct navigation', async ({ page }) => {
            const { fixtures } = readHarnessManifest();
            const projectId = fixtures.customRenderProjectId;

            await page.goto(`/quarry/projects/${projectId}`);
            await expect(page.getByRole('tab', { name: 'Audits' })).toHaveCount(0);

            const response = await page.goto(`/quarry/projects/${projectId}/audits`);
            expect(response?.status()).toBeGreaterThanOrEqual(400);
            await expect(page.getByText('Audit Filters')).toHaveCount(0);
            await expect(page.getByText('No audit events found')).toHaveCount(0);
        });
    });

    test.describe('admins and operators should see the audits tab', () => {
        test.use({ storageState: actorStorageState('user_admin') });

        test('exposes the audits tab and log to admins', async ({ page }) => {
            const { fixtures } = readHarnessManifest();
            const projectId = fixtures.customRenderProjectId;

            await page.goto(`/quarry/projects/${projectId}`);
            const auditsTab = page.getByRole('tab', { name: 'Audits' });
            await expect(auditsTab).toBeVisible();

            await auditsTab.click();
            await expect(page).toHaveURL(new RegExp(`/quarry/projects/${projectId}/audits$`));

            await expect(
                page.getByText('Audit Filters').or(page.getByText('No audit events found'))
            ).toBeVisible();
        });
    });
});

test.describe('wall administration form', () => {
    test.use({ storageState: actorStorageState('user_admin') });

    test('reacts to trimmed input, creates one wall and opens it', async ({ page }) => {
        const wallSlug = `harness-created-${Date.now().toString(36)}`;
        await page.goto('/admin/walls');
        const dialog = page.getByRole('dialog');
        // The server-rendered button can precede hydration; retry only opening the dialog.
        await expect(async () => {
            if (!(await dialog.isVisible()))
                await page
                    .getByRole('button', { name: 'Add wall' })
                    .first()
                    .click({ timeout: 1500 });
            await expect(dialog).toBeVisible({ timeout: 1500 });
        }).toPass({ timeout: 10000 });
        const input = dialog.getByRole('textbox', { name: 'Address' });
        const addButton = dialog.getByRole('button', { name: 'Add wall' });
        await expect(addButton).toBeDisabled();
        await input.fill('   ');
        await expect(addButton).toBeDisabled();
        await input.fill(wallSlug);
        await expect(addButton).toBeEnabled();
        await addButton.click();

        await expect(page.getByText(`${wallSlug} added`).last()).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/admin/walls/${wallSlug}$`));
        await page.goto('/admin/walls');
        await page.getByPlaceholder('Search walls or what they show').fill(wallSlug);
        await expect(page.getByRole('listitem').filter({ hasText: wallSlug })).toHaveCount(1);
    });
});
