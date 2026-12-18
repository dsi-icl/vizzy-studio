import { expect, test } from 'playwright/test';

import {
    actorStorageState,
    installDeviceIdentity,
    openLayer,
    readHarnessManifest
} from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });
test('a role change propagates across gateways while editing and enrolled displays stay connected', async ({
    page,
    browser
}) => {
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' || !process.env.TEST_SECOND_GATEWAY,
        'Disposable gateway pair'
    );
    test.setTimeout(150000);
    const { fixtures, devices } = readHarnessManifest();
    const options = {
        baseURL: process.env.TEST_SECOND_GATEWAY,
        storageState: actorStorageState('user_editor')
    };
    const [author, gallery, controller] = await Promise.all([
        browser.newContext(options),
        browser.newContext(options),
        browser.newContext(options)
    ]);
    try {
        const wallId = fixtures.galleryWallId;
        await installDeviceIdentity(gallery, {
            kind: 'gallery',
            device: devices.dev_gallery_active,
            wallId
        });
        await installDeviceIdentity(controller, {
            kind: 'controller',
            device: devices.dev_controller_active,
            wallId
        });
        const [projects, studio, code, grid, remote] = await Promise.all([
            author.newPage(),
            author.newPage(),
            author.newPage(),
            gallery.newPage(),
            controller.newPage()
        ]);
        if (!fixtures.workspaceRoles) throw Error('Missing role test fixture');
        const { project: id, commit, slide } = fixtures.workspaceRoles;
        const path = 'lib/permissions.ts';
        const url = '/api/projects/' + id + '/workspace/';
        const { version } = await (await page.request.get(url + 'tree')).json();
        const saved = await page.request.put(url + 'files/' + path, {
            headers: { 'x-vizzy-workspace': '1' },
            data: { version, text: "export const caption='Before grant';" }
        });
        expect(saved.ok()).toBe(true);
        const opened = new Set<string>();
        const closed: string[] = [];
        for (const screen of [studio, grid, remote, code])
            screen.on('websocket', (socket) => {
                opened.add(new URL(socket.url()).pathname.split('/')[1]);
                if (/\/(bus|yjs)(\/|\?|$)/.test(socket.url()))
                    socket.on('close', () => closed.push(new URL(socket.url()).pathname));
            });
        await Promise.all([
            page.goto('/admin/users'),
            projects.goto('/quarry'),
            studio.goto('/quarry/editor/' + id + '/' + commit + '/' + slide),
            code.goto('/quarry/projects/' + id + '/source?file=' + path),
            grid.goto('/gallery?w=' + wallId + '&c=0&r=0&enroll'),
            remote.goto('/controller?w=' + wallId + '&c=0&r=0')
        ]);
        await expect(
            grid.getByText('Harness Public Project', { exact: true }).first()
        ).toBeVisible();
        await expect(remote.getByText('Nothing to control just yet')).toBeVisible();
        await expect(studio.locator('.konvajs-content canvas').first()).toBeAttached();
        await openLayer(studio, 'Editable harness layer');
        await studio.getByRole('button', { name: 'Edit text' }).click();
        const dialog = studio.getByRole('dialog', { name: 'Edit Text Layer' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByText('Loading text…')).toBeHidden({ timeout: 14000 });
        expect(opened.has('yjs')).toBe(true);
        const editor = code.locator('.cm-content');
        await expect(editor).toContainText('Before grant');
        const admin = projects
            .getByRole('navigation', { name: 'Product' })
            .getByRole('link', { name: 'Operations', exact: true });
        await expect(admin).toHaveCount(0);
        await page.getByRole('searchbox').fill('editor@test.local');
        await projects.bringToFront();
        closed.length = 0;
        for (const grant of [true, false]) {
            // The search filters as it is typed; act on the matching person's row only.
            await page
                .getByRole('row', { name: /editor@test\.local/ })
                .getByRole('button', { name: /^Actions for / })
                .click();
            await page.getByRole('menuitem', { name: 'Change role' }).press('ArrowRight'); // opens the role submenu
            await page
                .getByRole('menuitemradio', { name: grant ? 'Operator' : 'Editor', exact: true })
                .click();
            await page
                .getByRole('alertdialog')
                .getByRole('button', { name: 'Change role', exact: true })
                .click();
            await expect(admin).toHaveCount(grant ? 1 : 0, { timeout: 45000 });
            const check = await author.newPage();
            await check.goto('/admin/processing');
            await expect(check).toHaveURL(grant ? /\/admin\/processing\/?$/ : /\/quarry\/?$/);
            await check.close();
            await projects.bringToFront();
        }
        await expect(
            grid.getByText('Harness Public Project', { exact: true }).first()
        ).toBeVisible();
        await expect(remote.getByText('Nothing to control just yet')).toBeVisible();
        await expect(editor).toContainText('Before grant');
        const editable = dialog.locator('[contenteditable="true"]');
        await editable.click();
        await editable.pressSequentially(' still editing');
        await expect(editable).toContainText('still editing');
        expect(closed).toEqual([]);
    } finally {
        await Promise.all([author.close(), gallery.close(), controller.close()]);
    }
});
