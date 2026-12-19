import { test, expect, type Request } from 'playwright/test';

import { actorStorageState } from '../support/harness';
test.use({ storageState: 'apps/web/tests/.auth/user_admin.json' });
test('roles are a fixed ladder, shown read-only, and People changes a person’s role', async ({
    page
}) => {
    await page.goto('/admin/roles');
    // Decision 107: Public, User, Operator, Administrator; Editor is now User, and no Viewer.
    await expect(
        page.getByRole('columnheader', { name: 'Public Not signed in', exact: true })
    ).toBeVisible();
    for (const role of ['User', 'Operator', 'Administrator'])
        // Each account role column also counts its people, e.g. "User 3 people".
        await expect(
            page.getByRole('columnheader', { name: new RegExp(`^${role} \\d+ people$`) })
        ).toBeVisible();
    for (const retired of [/^Viewer/, /^Editor/])
        await expect(page.getByRole('columnheader', { name: retired })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New role' })).toHaveCount(0);
    // Publishing follows the project.publish grant, not project ownership alone (PLT-10/11).
    const publish = page.getByRole('row', { name: /^Publish projects they own or edit/ });
    await expect(publish.getByLabel('Yes')).toHaveCount(2);
    await expect(publish.getByLabel('No')).toHaveCount(2);
    // Public browses; creating projects starts at User.
    const create = page.getByRole('row', { name: /^Create projects/ });
    await expect(create.getByLabel('Yes')).toHaveCount(3);
    await expect(create.getByLabel('No')).toHaveCount(1);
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
    await expect(page.getByRole('menuitemradio', { name: 'User', exact: true })).toBeChecked();
    await expect(page.getByRole('menuitemradio', { name: 'Operator', exact: true })).toBeVisible();
    await expect(
        page.getByRole('menuitemradio', { name: 'Administrator', exact: true })
    ).toBeVisible();
    await expect(page.getByRole('menuitemradio')).toHaveCount(3);

    // People moves a person up to Operator and back down to User, each after confirming.
    const row = page.getByRole('row', { name: /viewer@test\.local/ });
    const changeTo = async (role: 'Operator' | 'User') => {
        if (!(await page.getByRole('menuitemradio', { name: role, exact: true }).isVisible())) {
            await row.getByRole('button', { name: /^Actions for / }).click();
            await page.getByRole('menuitem', { name: 'Change role' }).press('ArrowRight');
        }
        await page.getByRole('menuitemradio', { name: role, exact: true }).click();
        await page
            .getByRole('alertdialog', { name: `Make Viewer Test ${role}?` })
            .getByRole('button', { name: 'Change role' })
            .click();
        await expect(page.getByText(`Viewer Test is now ${role}`)).toBeVisible();
        await page.reload();
        await page.getByRole('searchbox').fill('viewer@test.local');
        await expect(row.getByRole('cell').nth(1)).toHaveText(role);
    };
    await changeTo('Operator');
    await changeTo('User');
});

test('People grants and removes the trusted-publisher grant per person (OPS-P-62)', async ({
    page,
    browser
}) => {
    // The grant's server calls, kept to replay as other people below.
    const calls: Request[] = [];
    page.on('request', (r) => {
        if (r.method() === 'POST' && r.postData()?.includes('"trustedPublisher"')) calls.push(r);
    });
    const row = () => page.getByRole('row', { name: /viewer@test\.local/ });
    const menu = async () => {
        await page.getByRole('searchbox').fill('viewer@test.local');
        await row()
            .getByRole('button', { name: /^Actions for / })
            .click();
        return page.getByRole('menuitemcheckbox', { name: /^Trusted publisher/ });
    };
    await page.goto('/admin/users');
    // The harness viewer account is a User who views one project (decision 107); the grant is per person.
    await expect(row().getByRole('cell').nth(1)).toHaveText('User');
    const grant = await menu();
    await expect(grant).not.toBeChecked();
    await grant.click();
    await page.getByRole('button', { name: 'Grant', exact: true }).click();
    await expect(page.getByText('Viewer Test is a trusted publisher')).toBeVisible();
    // The grant is stored: it is still shown after a fresh load.
    await page.reload();
    await expect(row().getByRole('cell').nth(1)).toHaveText('UserTrusted publisher');
    const revoke = await menu();
    await expect(revoke).toBeChecked();
    await revoke.click();
    await page.getByRole('button', { name: 'Remove grant', exact: true }).click();
    await expect(page.getByText('Viewer Test is no longer a trusted publisher')).toBeVisible();
    await page.reload();
    await expect(row().getByRole('cell').nth(1)).toHaveText('User');

    // The server allows operators as well as administrators, and refuses Users.
    expect(calls).toHaveLength(2);
    const [grantCall, revokeCall] = calls;
    const replay = async (
        actor: 'user_operator' | 'user_editor',
        call: Request
    ): Promise<{ status: number; text: string }> => {
        const context = await browser.newContext({ storageState: actorStorageState(actor) });
        // The replay carries this person's own session, not the administrator's.
        const headers = Object.fromEntries(
            Object.entries(await call.allHeaders()).filter(
                ([name]) => !['cookie', 'content-length'].includes(name) && !name.startsWith(':')
            )
        );
        const response = await context.request.post(call.url(), {
            headers,
            data: call.postData() ?? ''
        });
        const result = { status: response.status(), text: await response.text() };
        await context.close();
        return result;
    };
    const refused = await replay('user_editor', grantCall!);
    expect(refused.status).toBe(403);
    expect(refused.text).toContain('Forbidden');
    await page.reload();
    await expect(row().getByRole('cell').nth(1)).toHaveText('User');
    const granted = await replay('user_operator', grantCall!);
    expect(granted.status, granted.text).toBe(200);
    expect(granted.text).not.toContain('error');
    await page.reload();
    await expect(row().getByRole('cell').nth(1)).toHaveText('UserTrusted publisher');
    const removed = await replay('user_operator', revokeCall!);
    expect(removed.status, removed.text).toBe(200);
    await page.reload();
    await expect(row().getByRole('cell').nth(1)).toHaveText('User');
});

// Better Auth accounts keep their id in `_id` alone, so People must find them by it.
test('People suspends and reinstates a person', async ({ page }) => {
    const row = () => page.getByRole('row', { name: /suspend@test\.local/ });
    const act = async (action: 'Suspend' | 'Reinstate') => {
        await page.getByRole('searchbox').fill('suspend@test.local');
        await row()
            .getByRole('button', { name: /^Actions for / })
            .click();
        await page.getByRole('menuitem', { name: action, exact: true }).click();
    };
    await page.goto('/admin/users');
    await act('Suspend');
    await page.getByRole('button', { name: 'Suspend', exact: true }).click();
    await expect(page.getByText('Suspend Test suspended')).toBeVisible();
    await expect(page.getByText('User not found')).toHaveCount(0);
    await expect(row()).toContainText('Suspended');
    await act('Reinstate');
    await expect(page.getByText('Suspend Test reinstated')).toBeVisible();
    await expect(row()).not.toContainText('Suspended');
});
