import { expect, test } from 'playwright/test';

import { actorStorageState, holdHydration } from '../support/harness';

test.describe('project library pilot', () => {
    test.use({ storageState: actorStorageState('user_admin') });
    test('opens health, storage, processing and smart collections in Operations', async ({
        page
    }) => {
        await page.goto('/admin/media');
        await expect(page.getByRole('heading', { name: 'Media and storage' })).toBeVisible();
        await page.getByLabel('Group storage by').selectOption('owner');
        await expect(page.getByRole('columnheader', { name: 'Owner', exact: true })).toBeVisible();
        await page.goto('/admin/projects');
        await page.getByRole('tab', { name: /Bulk history/ }).click();
        await expect(page.getByText(/Latest 100 bulk changes/)).toBeVisible();
        await page.getByRole('tab', { name: /Health/ }).click();
        await expect(page.getByRole('columnheader', { name: 'Flags' })).toBeVisible();
        await page.goto('/admin/processing');
        await expect(page.getByRole('heading', { name: 'Search coverage' })).toBeVisible();
        await page.getByLabel('Job type').selectOption('process_image_tiles');
        await page.goto('/admin/projects');
        const views = page.getByRole('navigation', { name: 'Library views' });
        await views.getByRole('button', { name: /^No owner/ }).click();
        await views.getByRole('button', { name: 'New collection' }).click();
        const dialog = page.getByRole('dialog');
        const name = 'Smart test ' + Date.now();
        await dialog.getByLabel('Name', { exact: true }).fill(name);
        await dialog.getByRole('checkbox', { name: /Smart collection/ }).check();
        await dialog.getByRole('button', { name: 'Save', exact: true }).click();
        await views.getByRole('button', { name: 'All projects', exact: true }).click();
        await views.getByRole('button', { name, exact: true }).click();
        await expect(page.getByRole('button', { name: 'No owner', exact: true })).toBeVisible();
    });
    test('keeps the same Operations shell when moving from people to projects', async ({
        page
    }) => {
        // Type while the page is still server-rendered: the search waits for hydration, so the
        // text reaches the filter instead of being lost.
        const release = await holdHydration(page);
        await page.goto('/admin/users', { waitUntil: 'commit' });
        const email = page.getByPlaceholder('Search by name or email');
        await expect(email).toBeVisible({ timeout: 20000 });
        const typed = email.fill('editor@test.local');
        await page.waitForTimeout(500);
        release();
        await typed;
        await expect(page.locator('tbody tr')).toHaveCount(1);
        const shell = page.locator('[data-admin-content]');
        const original = await shell.boundingBox();
        const rail = page.getByRole('navigation', { name: 'Operations' });
        await rail.getByRole('link', { name: 'Content' }).click();
        await rail.getByRole('link', { name: 'Projects', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible({
            timeout: 15000
        });
        await expect(page.getByRole('button', { name: 'Manage labels' })).toBeVisible();
        expect(await shell.boundingBox()).toEqual(original);
        await expect(email).toHaveCount(0);
    });
    test('keeps a filter chosen before the page is live', async ({ page }) => {
        const release = await holdHydration(page);
        await page.goto('/admin/users', { waitUntil: 'commit' });
        const status = page.getByLabel('Status', { exact: true });
        await expect(status).toBeVisible({ timeout: 20000 });
        const chosen = status.selectOption('Suspended');
        await page.waitForTimeout(500);
        release();
        await chosen;
        await expect(page.getByRole('button', { name: 'Clear filters' }).first()).toBeVisible();
        await expect(status).toHaveValue('Suspended');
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
        await page.getByLabel('Search in').selectOption('published');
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
            await expect(
                dialog
                    .getByRole('list', { name: 'Matches' })
                    .getByRole('button', { name, exact: true, pressed: true })
            ).toBeVisible();
            await b('Check changes').click();
            await b('Apply to 1 project').click();
            await b('Undo changes').click();
            await expect(dialog).toContainText('Done');
            await expect(dialog).toContainText('1 updated');
            await b('Done').click();
            await b(name).click();
            await expect(page.getByText('No projects found')).toBeVisible();
        } finally {
            await page.keyboard.press('Escape');
            await b('Manage ' + name).click();
            await b('Remove').click();
            await b('Remove collection').click();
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
            const collection = dialog
                .getByRole('list', { name: 'Matches' })
                .getByRole('button', { name, exact: true });
            await collection.click();
            await expect(collection).toHaveAttribute('aria-pressed', 'true');
            await button('Check changes').click();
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
            await button('Remove').click();
            await button('Remove collection').click();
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
            await dialog.getByLabel('Name', { exact: true }).fill(name);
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
        const matches = dialog.getByRole('list', { name: 'Matches' });
        for (const name of names) {
            await matches.getByRole('button', { name, exact: true }).click();
            await expect(matches.getByRole('button', { name, exact: true })).toHaveAttribute(
                'aria-pressed',
                'true'
            );
        }
        await b('Check changes').click();
        await b('Apply to 1 project').click();
        await expect(dialog).toContainText('1 updated');
        await b('Done').click();
        for (const name of names)
            await page
                .getByRole('navigation', { name: 'Library views' })
                .getByRole('button', { name, exact: true })
                .click();
        await expect(page.locator('tbody tr')).toHaveCount(1);
        for (const name of names) await expect(page.locator('tbody tr')).toContainText(name);
        for (const name of names) {
            await b('Manage ' + name).click();
            await b('Remove').click();
            await b('Remove label').click();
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
        await expect(page.getByLabel('Search projects')).toBeVisible();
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
        await dialog.getByRole('button', { name: 'Check changes' }).click();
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
        await b('All projects').click();
        await b(name).click();
        await expect(page.locator('tbody tr')).toHaveCount(1);
        await b('Manage ' + name).click();
        await b('Remove').click();
        await b('Remove view').click();
        await expect(b(name)).toHaveCount(0);
        await page.goto('/admin/processing');
        await expect(page.getByRole('heading', { name: 'Search coverage' })).toBeVisible();
        const rail = page.getByRole('navigation', { name: 'Operations' });
        for (const group of ['People', 'Activity', 'Settings'])
            await expect(rail.getByRole('link', { name: group })).toHaveCount(0);
        for (const section of ['users', 'roles', 'audit', 'settings']) {
            await page.goto('/admin/' + section);
            await expect(page).toHaveURL(/\/admin\/walls\/?$/);
        }
    });
});
test.describe('editor', () => {
    test.use({ storageState: actorStorageState('user_editor') });
    test('does not open Operations or signage (decisions 4 and 33)', async ({ page }) => {
        for (const path of ['/admin/signage', '/admin/projects', '/admin']) {
            await page.goto(path);
            await expect(page).toHaveURL(/\/quarry\/?$/);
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
        const rail = page.getByRole('navigation', { name: 'Operations' });
        await rail.getByRole('link', { name: 'People' }).click();
        await expect(page.getByPlaceholder('Search by name or email')).toBeVisible();
        await rail.getByRole('link', { name: 'Content' }).click();
        await expect(search).toHaveValue('Harness');
        await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBe(180);
        await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    });
    test('moves between operational views and retains the job filter', async ({ page }) => {
        // Section links (Processing under Content) show only on the open rail, from 1024 px up;
        // the compact tablet rail has the groups alone (prototype siderail).
        await page.setViewportSize({ width: 1280, height: 850 });
        await page.goto('/admin/processing');
        await page.getByLabel('Job type').selectOption('process_image_tiles');
        const rail = page.getByRole('navigation', { name: 'Operations' });
        await rail.getByRole('link', { name: 'Activity' }).click();
        await expect(page.getByRole('button', { name: 'Show filters' })).toBeVisible();
        await rail.getByRole('link', { name: 'Content' }).click();
        await rail.getByRole('link', { name: 'Processing' }).click();
        await expect(page.getByLabel('Job type')).toHaveValue('process_image_tiles');
    });
    test('confirms a full check and signals an offline browser', async ({ page, context }) => {
        await page.goto('/admin/processing');
        await page.getByRole('button', { name: 'Check library' }).click();
        await expect(page.getByRole('alertdialog')).toContainText('Check the library?');
        await page.getByRole('button', { name: 'Cancel' }).click();
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
        await context.setOffline(true);
        const notice = page.getByText(/browser is offline/);
        await expect(notice).toBeVisible();
        await context.setOffline(false);
        await expect(notice).toHaveCount(0);
    });
});
