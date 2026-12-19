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
    // Publishing follows the project.publish grant, not project ownership alone (PLT-10/11).
    const publish = page.getByRole('row', { name: /^Publish projects they own or edit/ });
    await expect(publish.getByLabel('Yes')).toHaveCount(2);
    await expect(publish.getByLabel('No')).toHaveCount(1);
    await expect(
        page.getByText(
            'Only Administrators, Operators and trusted publishers publish, and only projects they own or edit.'
        )
    ).toBeVisible();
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

test('People grants and removes the trusted-publisher grant per person (OPS-P-62)', async ({
    page
}) => {
    const row = () => page.getByRole('row', { name: /viewer@test\.local/ });
    const menu = async () => {
        await page.getByRole('searchbox').fill('viewer@test.local');
        await row()
            .getByRole('button', { name: /^Actions for / })
            .click();
        return page.getByRole('menuitemcheckbox', { name: /^Trusted publisher/ });
    };
    await page.goto('/admin/users');
    await expect(row().getByRole('cell').nth(1)).toHaveText('Editor');
    const grant = await menu();
    await expect(grant).not.toBeChecked();
    await grant.click();
    await page.getByRole('button', { name: 'Grant', exact: true }).click();
    await expect(page.getByText('Viewer Test is a trusted publisher')).toBeVisible();
    // The grant is stored: it is still shown after a fresh load.
    await page.reload();
    await expect(row().getByRole('cell').nth(1)).toHaveText('EditorTrusted publisher');
    const revoke = await menu();
    await expect(revoke).toBeChecked();
    await revoke.click();
    await page.getByRole('button', { name: 'Remove grant', exact: true }).click();
    await expect(page.getByText('Viewer Test is no longer a trusted publisher')).toBeVisible();
    await page.reload();
    await expect(row().getByRole('cell').nth(1)).toHaveText('Editor');
});
