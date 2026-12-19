import { expect, test, type Page } from 'playwright/test';

import { actorStorageState, holdHydration, readHarnessManifest } from '../support/harness';

test.describe('custom-render project navigation', () => {
    test.use({ storageState: actorStorageState('user_editor') });

    test('keeps media management available and releases in Versions', async ({ page }) => {
        const { fixtures } = readHarnessManifest();
        await page.goto(`/quarry/projects/${fixtures.customRenderProjectId}`);

        // The project menu (decision 58) replaces the tabs. A custom renderer's releases are
        // withdrawn from Versions per format (STU-P-17), so it keeps Versions instead of
        // hiding the old Stages tab.
        const menu = page.getByRole('navigation', { name: 'Project' });
        await expect(menu.getByRole('link', { name: 'Versions' })).toBeVisible();
        await menu.getByRole('link', { name: 'Media' }).click();
        await expect(page).toHaveURL(
            new RegExp(`/quarry/projects/${fixtures.customRenderProjectId}/media$`)
        );
        await expect(page.getByRole('heading', { name: 'Media', exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Upload', exact: true }).first().click();
        await expect(
            page.getByRole('dialog').getByText('Upload media', { exact: true })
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
            await expect(
                page
                    .getByRole('navigation', { name: 'Project' })
                    .getByRole('link', { name: 'Overview' })
            ).toHaveAttribute('aria-current', 'page');
            await expect(page.getByRole('link', { name: 'View all' })).toBeVisible();
            await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0);

            const response = await page.goto(`/quarry/projects/${projectId}/audits`);
            expect(response?.status()).toBeGreaterThanOrEqual(400);
            await expect(page.getByRole('heading', { name: 'Audit log' })).toHaveCount(0);
            await expect(page.getByText('No audit events found')).toHaveCount(0);
        });
    });

    test.describe('admins and operators should see the audits tab', () => {
        test.use({ storageState: actorStorageState('user_admin') });

        test('exposes the audits tab and log to admins', async ({ page }) => {
            const { fixtures } = readHarnessManifest();
            const projectId = fixtures.customRenderProjectId;

            await page.goto(`/quarry/projects/${projectId}`);
            const auditLog = page.getByRole('link', { name: 'Audit log' });
            await expect(auditLog).toBeVisible();

            await auditLog.click();
            await expect(page).toHaveURL(new RegExp(`/quarry/projects/${projectId}/audits$`));

            await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
            await expect(
                page
                    .getByText('Filters', { exact: true })
                    .or(page.getByText('No audit events found'))
                    .first()
            ).toBeVisible();
        });
    });
});

test.describe('wall administration form', () => {
    test.use({ storageState: actorStorageState('user_admin') });

    // Every wall a test adds is deleted after it through the Delete wall action, so later specs
    // (the Facility screenshot among them) see only the fixture walls.
    const added: string[] = [];
    test.afterEach(async ({ page }) => {
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        for (const slug of added.splice(0)) {
            await page.goto('/admin/walls/' + slug);
            await page
                .getByRole('button', { name: /^Actions for / })
                .first()
                .click();
            await page.getByRole('menuitem', { name: 'Delete wall' }).click();
            await page.getByRole('textbox', { name: `Type ${slug} to confirm` }).fill(slug);
            await page.getByRole('button', { name: 'Delete wall', exact: true }).click();
            await expect(page).toHaveURL(/\/admin\/walls$/);
        }
    });

    /** Opens Add wall; the button waits for hydration, so a click is never lost. */
    async function openAddWall(page: Page, slug: string) {
        added.push(slug);
        await page.goto('/admin/walls');
        await page.getByRole('button', { name: 'Add wall' }).first().click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('textbox', { name: 'Address' }).fill(slug);
        return dialog;
    }

    test('reacts to trimmed input, creates one wall and opens it', async ({ page }) => {
        const wallSlug = `harness-created-${Date.now().toString(36)}`;
        added.push(wallSlug);
        // Click while the page is still server-rendered: the button waits for hydration, so the
        // click opens the dialog instead of being lost.
        const release = await holdHydration(page);
        await page.goto('/admin/walls', { waitUntil: 'commit' });
        const add = page.getByRole('button', { name: 'Add wall' }).first();
        await expect(add).toBeVisible({ timeout: 20000 });
        const clicked = add.click();
        await page.waitForTimeout(500);
        release();
        await clicked;
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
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
        // A new wall's screens have not joined yet, so Needs attention names it too.
        await expect(
            page
                .getByRole('region', { name: 'Walls' })
                .getByRole('listitem')
                .filter({ hasText: wallSlug })
        ).toHaveCount(1);
    });

    test('renames a wall without giving it a screen layout', async ({ page }) => {
        const wallSlug = `harness-renamed-${Date.now().toString(36)}`;
        const dialog = await openAddWall(page, wallSlug);
        await dialog.getByRole('button', { name: 'Add wall' }).click();
        await expect(page).toHaveURL(new RegExp(`/admin/walls/${wallSlug}$`));
        await expect(page.getByRole('heading', { name: wallSlug, level: 1 })).toBeVisible();
        // A new wall starts with the dialog's grid; clearing it leaves the wall without one.
        await page.getByRole('button', { name: `Actions for ${wallSlug}` }).click();
        await page.getByRole('menuitem', { name: 'Set up wall' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Clear layout' }).click();
        await expect(page.getByText('No screen layout yet')).toBeVisible();
        await page.getByRole('button', { name: `Actions for ${wallSlug}` }).click();
        await page.getByRole('menuitem', { name: 'Set up wall' }).click();
        const setup = page.getByRole('dialog');
        await setup.getByRole('textbox', { name: 'Name' }).fill('Harness renamed wall');
        await setup.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(setup).toBeHidden();
        await expect(
            page.getByRole('heading', { name: 'Harness renamed wall', level: 1 })
        ).toBeVisible();
        await expect(page.getByText('No screen layout yet')).toBeVisible();
    });

    test('saves a wall set-up in one step, or not at all', async ({ page }) => {
        const wallSlug = `harness-setup-${Date.now().toString(36)}`;
        const dialog = await openAddWall(page, wallSlug);
        await dialog.getByRole('button', { name: 'Add wall' }).click();
        await expect(page).toHaveURL(new RegExp(`/admin/walls/${wallSlug}$`));
        // The URL changes before the wall page replaces the list, whose row has the same menu.
        await expect(page.getByRole('heading', { name: wallSlug, level: 1 })).toBeVisible();
        await page.getByRole('button', { name: `Actions for ${wallSlug}` }).click();
        await page.getByRole('menuitem', { name: 'Set up wall' }).click();
        const setup = page.getByRole('dialog');
        await setup.getByRole('textbox', { name: 'Name' }).fill('Harness refused set-up');
        await setup.getByRole('spinbutton', { name: 'Columns' }).fill('99');
        await setup.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(page.getByText(/cannot exceed/).last()).toBeVisible();
        // The refused layout kept the name too.
        await page.reload();
        await expect(page.getByRole('heading', { name: wallSlug, level: 1 })).toBeVisible();
        await expect(page.getByText('4 × 2 · 1920 × 1080')).toBeVisible();
    });

    test('adds a wall with its layout in one step, or not at all', async ({ page }) => {
        const wallSlug = `harness-layout-${Date.now().toString(36)}`;
        const dialog = await openAddWall(page, wallSlug);
        await dialog.getByRole('spinbutton', { name: 'Columns' }).fill('99');
        await dialog.getByRole('button', { name: 'Add wall' }).click();
        await expect(page.getByText(/cannot exceed/).last()).toBeVisible();
        await expect(dialog).toBeVisible();
        // The refused layout left no wall behind, so the corrected one adds it.
        await dialog.getByRole('spinbutton', { name: 'Columns' }).fill('2');
        await dialog.getByRole('spinbutton', { name: 'Rows' }).fill('1');
        await dialog.getByRole('button', { name: 'Add wall' }).click();
        await expect(page).toHaveURL(new RegExp(`/admin/walls/${wallSlug}$`));
        await expect(page.getByText('2 × 1 · 1920 × 1080')).toBeVisible();
    });

    test('names each screen that is not connected to assistive technology', async ({ page }) => {
        const wallSlug = `harness-screens-${Date.now().toString(36)}`;
        const dialog = await openAddWall(page, wallSlug);
        await dialog.getByRole('spinbutton', { name: 'Columns' }).fill('2');
        await dialog.getByRole('spinbutton', { name: 'Rows' }).fill('1');
        await dialog.getByRole('button', { name: 'Add wall' }).click();
        await expect(page).toHaveURL(new RegExp(`/admin/walls/${wallSlug}$`));
        const screens = page.getByRole('region', { name: 'Screens' });
        await expect(screens.getByRole('img', { name: 'Screen 1, not connected' })).toBeVisible();
        await expect(screens.getByRole('img', { name: 'Screen 2, not connected' })).toBeVisible();
    });

    test('Needs attention shows the services check as the server answers it', async ({ page }) => {
        // Unmocked: whatever this stack's compiler answers is what the page must say.
        const answered = page.waitForResponse(async (response) =>
            /\/_serverFn\//.test(response.url())
                ? /"(Linux Bubblewrap|Development Docker|Supervisor)"/.test(await response.text())
                : false
        );
        await page.goto('/admin/walls');
        // The serialised answer carries its state as a string value, as the visual spec relies on.
        const body = await (await answered).text();
        const state = /"unavailable"/.test(body)
            ? 'unavailable'
            : /"busy"/.test(body)
              ? 'busy'
              : 'ready';
        const attention = page.getByRole('region', { name: /Needs attention/ });
        await expect(attention.locator('[data-slot="skeleton"]')).toHaveCount(0);
        await expect(attention.getByText('Preview compiler unavailable')).toHaveCount(
            state === 'unavailable' ? 1 : 0
        );
        await expect(attention.getByText('No free runtime slots')).toHaveCount(
            state === 'busy' ? 1 : 0
        );
    });

    test('marks Facility in the rail when the walls cannot be checked', async ({ page }) => {
        // Only the rail's list of walls fails; the page is another Operations page.
        await page.route(/\/_serverFn\//, async (route) => {
            if (route.request().method() !== 'GET') return route.continue();
            const response = await route.fetch();
            const body = await response.text();
            if (/allowLivePreview/.test(body) && /lastSeen/.test(body))
                return route.abort('failed');
            await route.fulfill({ response, body });
        });
        await page.goto('/admin/projects');
        await expect(
            page
                .getByRole('navigation', { name: 'Operations' })
                .getByRole('img', { name: 'Could not check the walls and devices' })
        ).toBeVisible({ timeout: 20000 });
    });

    test('says when what a wall shows cannot be loaded, and retries', async ({ page }) => {
        // Only the request for what the wall shows fails, until Retry.
        let failing = true;
        await page.route(/\/_serverFn\/.*boundCommitId/, (route) =>
            failing ? route.abort('failed') : route.continue()
        );
        await page.goto('/admin/walls/test-wall-1');
        const showing = page
            .getByRole('definition')
            .filter({ has: page.getByText('Could not load') });
        await expect(showing).toBeVisible({ timeout: 20000 });
        failing = false;
        await showing.getByRole('button', { name: 'Retry' }).click();
        await expect(page.getByText('Harness Public Project', { exact: true })).toBeVisible();
    });
});
