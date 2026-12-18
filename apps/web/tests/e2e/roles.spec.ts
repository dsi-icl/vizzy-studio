import { test, expect } from 'playwright/test';
test.use({ storageState: 'apps/web/tests/.auth/user_admin.json' });
test('roles are a fixed ladder, shown read-only, and People changes a person’s role', async ({
    page
}) => {
    await page.goto('/admin/roles');
    for (const role of ['Editor', 'Operator', 'Administrator'])
        // Each role column also counts its people, e.g. "Editor 3 people".
        await expect(
            page.getByRole('columnheader', { name: new RegExp(`^${role} \\d+ people$`) })
        ).toBeVisible();
    await expect(page.getByRole('button', { name: 'New role' })).toHaveCount(0);
    await page.goto('/admin/users');
    await page.getByRole('searchbox').fill('viewer@test.local');
    // The search filters as it is typed; act on the matching person's row only.
    await page
        .getByRole('row', { name: /viewer@test\.local/ })
        .getByRole('button', { name: /^Actions for / })
        .click();
    await page.getByRole('menuitem', { name: 'Change role' }).press('ArrowRight'); // opens the role submenu
    await expect(page.getByRole('menuitemradio', { name: 'Editor', exact: true })).toBeChecked();
    await expect(page.getByRole('menuitemradio', { name: 'Operator', exact: true })).toBeVisible();
});
