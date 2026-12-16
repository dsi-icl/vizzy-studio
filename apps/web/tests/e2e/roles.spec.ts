import { test, expect } from 'playwright/test';
test.use({ storageState: 'apps/web/tests/.auth/user_admin.json' });
test('custom roles show their impact, survive a reload and preserve assignment history', async ({
    page
}) => {
    const name = 'Production assistants ' + crypto.randomUUID().slice(0, 8);
    await page.goto('/admin/roles');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('New role').click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('View processing jobs').check();
    await button('Save role').click();
    await expect(button('Duplicate grants')).toBeVisible();
    await button('Assignments').click();
    await page
        .getByRole('combobox', { name: 'Account' })
        .selectOption({ label: 'viewer@test.local' });
    await page.getByLabel(name).check();
    await expect(page.getByText('Adding · View processing jobs')).toBeVisible();
    await button('Save assignments').click();
    await expect(button('Save assignments')).toBeDisabled();
    await expect(page.getByText('Adding · View processing jobs')).toHaveCount(0);
    await page.reload();
    await page.getByRole('button', { name: new RegExp(name) }).click();
    await page.getByLabel('View cluster statistics').check();
    await expect(page.getByText('1 assigned · 1 account will change permissions')).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill(name + ' updated');
    await button('Save role').click();
    await expect(page.getByRole('button', { name: new RegExp(name + ' updated') })).toBeVisible();
    await button('Assignments').click();
    await page
        .getByRole('combobox', { name: 'Account' })
        .selectOption({ label: 'viewer@test.local' });
    await expect(page.getByLabel(name + ' updated')).toBeChecked();
    await page.getByLabel(name + ' updated').uncheck();
    await button('Save assignments').click();
    await expect(page.getByText(/Removing ·/)).toHaveCount(0);
    await button('History').click();
    await expect(page.getByText(/assignment · viewer@test.local/).first()).toBeVisible();
});
