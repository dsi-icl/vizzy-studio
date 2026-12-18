import { test, expect } from 'playwright/test';
test.use({ storageState: 'apps/web/tests/.auth/user_admin.json' });
test('roles are a fixed ladder, shown read-only, and People changes a person’s role', async ({
    page
}) => {
    await page.goto('/admin/roles');
    for (const role of ['Editor', 'Operator', 'Administrator'])
        await expect(page.getByRole('columnheader', { name: role, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New role' })).toHaveCount(0);
    await page.goto('/admin/users');
    await page.getByRole('searchbox').fill('viewer@test.local');
    await page
        .getByRole('button', { name: /^Actions for / })
        .first()
        .click();
    await page.getByRole('menuitem', { name: 'Change role' }).click();
    await expect(page.getByRole('menuitemradio', { name: 'Editor', exact: true })).toBeChecked();
    await expect(page.getByRole('menuitemradio', { name: 'Operator', exact: true })).toBeVisible();
});
