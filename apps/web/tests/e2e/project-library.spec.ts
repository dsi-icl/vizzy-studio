import { expect, test } from 'playwright/test';

import { actorStorageState } from '../support/harness';

test.describe('project library pilot', () => {
    test.use({ storageState: actorStorageState('user_admin') });
    test('opens health, storage, processing and smart collections in the admin shell', async ({
        page
    }) => {
        await page.goto('/admin');
        await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
        await page.getByRole('button', { name: 'storage', exact: true }).click();
        await page.getByLabel('Group storage by').selectOption('owner');
        await expect(page.getByRole('columnheader', { name: 'Owner', exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'bulk history', exact: true }).click();
        await expect(page.getByText(/Latest 100 operations/)).toBeVisible();
        await page.getByRole('tab', { name: 'Processing' }).click();
        await expect(page.getByRole('heading', { name: 'Search coverage' })).toBeVisible();
        await page.getByLabel('Job type').selectOption('process_image_tiles');
        await page.getByRole('tab', { name: 'Overview' }).click();
        await page.getByRole('link', { name: /No owner/ }).click();
        await page.getByRole('button', { name: 'New collection' }).click();
        const dialog = page.getByRole('dialog');
        const name = 'Smart test ' + Date.now();
        await dialog.getByLabel('Name', { exact: true }).fill(name);
        await dialog.getByRole('checkbox', { name: /Smart collection/ }).check();
        await dialog.getByRole('button', { name: 'Save', exact: true }).click();
        await page.getByRole('button', { name: 'All active', exact: true }).click();
        await page.getByRole('button', { name, exact: true }).click();
        await expect(page.getByRole('button', { name: /No owner/ })).toBeVisible();
    });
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
    test('selects multiple public tags and narrows to every tag', async ({ page }) => {
        await page.goto('/admin/projects');
        const b = (name: string) => page.getByRole('button', { name, exact: true });
        await expect(page.getByLabel('Select this page')).toBeEnabled({ timeout: 30000 });
        const rows = page.locator('tbody tr');
        const originalCount = await rows.count();
        expect(originalCount).toBeGreaterThan(3);
        await b('Tags').click();
        const input = page.getByRole('searchbox', { name: 'Find tags' });
        await input.fill('regress');
        await page.getByRole('checkbox', { name: 'order-regression' }).check();
        await input.fill('publ');
        await page.getByRole('checkbox', { name: 'public', exact: true }).check();
        await expect(page.locator('tbody tr')).toHaveCount(3);
        await page.getByLabel('Require every selected tag').check();
        await expect(page.locator('tbody tr')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(b('Harness Public Project')).toBeVisible();
        await b('Reset filters').click();
        await expect(rows).toHaveCount(originalCount);
    });
    test('searches slides, exports filtered results and remembers display settings', async ({
        page
    }) => {
        await page.goto('/admin/projects');
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        await expect(page.getByLabel('Select this page')).toBeEnabled({ timeout: 20000 });
        await page.keyboard.press('Control+k');
        const search = page.getByLabel('Search projects');
        await expect(search).toBeFocused();
        await search.fill('Visual harness');
        await page.getByLabel('Search scope').selectOption('published');
        const project = button('Harness Public Project');
        await expect(project).toBeEnabled();
        await project.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toContainText('Rendering baseline');
        await expect(dialog).not.toContainText('xmlns');
        await expect(dialog.locator('a[href*="#slide=slide-public-1"]')).toBeVisible();
        await button('Close project').click();
        const downloaded = page.waitForEvent('download');
        await button('Export CSV').click();
        const csv = await (await downloaded).createReadStream();
        let body = '';
        for await (const data of csv) body += data.toString();
        expect(body).toContain('Harness Public Project');
        expect(body).not.toContain('Harness Private Project');
        await button('Reset filters').click();
        await button('grid view').click();
        await page.reload();
        await expect(page.getByRole('article').first()).toBeVisible({ timeout: 15000 });
        await button('compact view').click();
        await page.getByText('Columns', { exact: true }).click();
        await page.getByRole('checkbox', { name: 'Owners', exact: true }).uncheck();
        await page.reload();
        await expect(button('compact view')).toHaveAttribute('aria-pressed', 'true', {
            timeout: 15000
        });
        await expect(page.getByRole('columnheader', { name: 'Owners' })).toHaveCount(0);
    });
    test('previews the matching slide and retains the search in the library', async ({ page }) => {
        await page.goto('/admin/projects');
        const search = page.getByLabel('Search projects');
        await expect(search).toBeVisible({ timeout: 20000 });
        await search.fill('Toolbar inputs primary');
        await expect(page.locator('mark').first()).toBeVisible({ timeout: 15000 });
        await page.getByRole('button', { name: 'Harness Private Project', exact: true }).click();
        const popup = page.waitForEvent('popup');
        await page
            .getByRole('link', { name: /Preview slide/ })
            .first()
            .click();
        const viewer = await popup;
        await expect(viewer.getByRole('button', { name: 'Slide 2', exact: true })).toHaveAttribute(
            'aria-current',
            'true',
            { timeout: 30000 }
        );
        await viewer.close();
        await page.getByRole('button', { name: 'Close project' }).click();
        await expect(search).toHaveValue('Toolbar inputs primary');
    });
    test('drop on a collection, review and undo', async ({ page }) => {
        const name = 'Drop test ' + Date.now();
        await page.goto('/admin/projects');
        const b = (name: string) => page.getByRole('button', { name, exact: true });
        const dialog = page.getByRole('dialog');
        await expect(page.getByLabel('Select this page')).toBeEnabled({ timeout: 20000 });
        await b('New collection').click();
        await dialog.getByLabel('Name').fill(name);
        await b('Save').click();
        await expect(b(name)).toBeVisible();
        try {
            const project = b('Harness Public Project');
            await project.dragTo(b(name));
            await expect(dialog.locator('select option:checked')).toHaveText(name);
            await b('Preview changes').click();
            await b('Apply to 1 project').click();
            await b('Undo changes').click();
            await expect(dialog).toContainText('Results · undo');
            await expect(dialog).toContainText('1 updated');
            await b('Done').click();
            await b(name).click();
            await expect(page.getByText('No projects found')).toBeVisible();
        } finally {
            await page.keyboard.press('Escape');
            await b('Manage ' + name).click();
            await b('Remove…').click();
            await b('Confirm removal').click();
            await expect(b(name)).toHaveCount(0);
        }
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

test.describe('operator pilot', () => {
    test.use({ storageState: actorStorageState('user_operator') });
    test('searches metadata but cannot read another owner’s draft or archive their project', async ({
        page
    }) => {
        await page.goto('/admin/projects');
        const search = page.getByLabel('Search projects');
        await search.fill('Toolbar inputs primary');
        await expect(page.getByText('No projects found')).toBeVisible();
        await search.fill('Harness Private Project');
        await page.getByLabel('Select Harness Private Project', { exact: true }).check();
        await page.getByRole('button', { name: 'Archive', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('button', { name: 'Preview changes' }).click();
        await expect(dialog).toContainText('0 eligible · 1 skipped');
        await expect(dialog.getByRole('button', { name: /Apply to/ })).toBeDisabled();
    });
    test('can save smart collections and inspect processing without admin actions', async ({
        page
    }) => {
        await page.goto('/admin/projects');
        const b = (name: string) => page.getByRole('button', { name, exact: true });
        const name = 'Pilot ' + Date.now();
        await page.getByLabel('Search projects').fill('Harness Private Project');
        await expect(page.locator('tbody tr')).toHaveCount(1);
        await b('New collection').click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('Name', { exact: true }).fill(name);
        await dialog.getByRole('checkbox', { name: /Smart collection/ }).check();
        await b('Save').click();
        await b('All active').click();
        await b(name).click();
        await expect(page.locator('tbody tr')).toHaveCount(1);
        await b('Manage ' + name).click();
        await b('Remove…').click();
        await b('Confirm removal').click();
        await expect(b(name)).toHaveCount(0);
        await page.getByRole('tab', { name: 'Processing' }).click();
        await expect(page.getByRole('heading', { name: 'Search coverage' })).toBeVisible();
        await expect(b('Check library')).toHaveCount(0);
        await expect(b('Retry')).toHaveCount(0);
        await expect(
            page.getByRole('tab', { name: /Stats|Config|Audits|Devices|Walls/ })
        ).toHaveCount(0);
        for (const section of ['stats', 'config', 'audits', 'walls', 'devices']) {
            await page.goto('/admin/' + section);
            await expect(page).toHaveURL(/\/admin\/users\/?$/);
        }
    });
});
test.describe('signage manager', () => {
    test.use({ storageState: actorStorageState('user_signage') });
    test('only sees signage even when opening a staff deep link', async ({ page }) => {
        for (const path of ['/admin/projects', '/admin/processing', '/admin']) {
            await page.goto(path);
            await expect(page).toHaveURL(/\/admin\/signage\/?$/);
            await expect(page.getByRole('tab')).toHaveText(['Signage']);
            await expect(page.getByRole('button', { name: 'Create slideshow' })).toBeVisible();
            await expect(page.getByLabel('Search projects')).toHaveCount(0);
        }
    });
});
test.describe('admin navigation', () => {
    test.use({
        storageState: actorStorageState('user_admin'),
        viewport: { width: 768, height: 850 }
    });
    test('restores keyboard focus, search and scroll on a tablet', async ({ page }) => {
        await page.goto('/admin/projects');
        const search = page.getByLabel('Search projects');
        await expect(page.getByLabel('Select this page')).toBeEnabled();
        await page.keyboard.press('/');
        await expect(search).toBeFocused();
        await search.fill('Harness');
        await expect(page.getByRole('button', { name: 'Reset filters' })).toBeVisible();
        const first = page.locator('[data-open-project]').first();
        await expect(first).toBeEnabled();
        await expect(async () => {
            await search.press('ArrowDown');
            await expect(first).toBeFocused({ timeout: 400 });
        }).toPass({ timeout: 5000 });
        await page.keyboard.press('Enter');
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(first).toBeFocused();
        const panel = page.locator('[data-admin-content]');
        await panel.evaluate((el) => el.scrollTo(0, 180));
        await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBe(180);
        await page.getByRole('tab', { name: 'Users', exact: true }).click();
        await expect(page.getByPlaceholder('Search users by email')).toBeVisible();
        await page.getByRole('tab', { name: 'Projects', exact: true }).click();
        await expect(search).toHaveValue('Harness');
        await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBe(180);
        await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    });
    test('moves between operational views and retains the job filter', async ({ page }) => {
        await page.goto('/admin/processing');
        await page.getByLabel('Job type').selectOption('process_image_tiles');
        await page.getByRole('link', { name: /Statistics/ }).click();
        await page.getByRole('link', { name: /Audit explorer/ }).click();
        await expect(page.getByRole('button', { name: 'Show filters' })).toBeVisible();
        await page.getByRole('link', { name: /Processing/ }).click();
        await expect(page.getByLabel('Job type')).toHaveValue('process_image_tiles');
    });
    test('confirms a full check and signals an offline browser', async ({ page, context }) => {
        await page.goto('/admin/processing');
        await page.getByRole('button', { name: 'Check library' }).click();
        await expect(page.getByRole('dialog')).toContainText('Check the library?');
        await page.getByRole('button', { name: 'Cancel' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await context.setOffline(true);
        const notice = page.getByText(/browser is offline/);
        await expect(notice).toBeVisible();
        await context.setOffline(false);
        await expect(notice).toHaveCount(0);
    });
});
