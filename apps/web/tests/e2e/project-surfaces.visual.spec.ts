import { resolve } from 'node:path';

import { test, expect } from 'playwright/test';

import { waitForGalleryReady, actorStorageState, waitForFonts } from '../support/harness';

const stylePath = ['visual', 'project-surfaces'].map((name) =>
    resolve(process.cwd(), 'apps/web/tests/' + name + '.css')
);

test('Gallery project details @visual', async ({ page }) => {
    await page.goto('/gallery');
    await waitForGalleryReady(page);
    const trigger = page.getByRole('button', { name: /Harness Public Project/ }).first();
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Harness Public Project', { exact: true }).first()).toBeVisible();
    await waitForFonts(page);
    await expect(dialog).toHaveScreenshot('gallery-details.png', { stylePath });
});

test.describe('Project management', () => {
    test.use({ storageState: actorStorageState('user_admin') });
    test('Administration wall list and filters @visual', async ({ page }) => {
        // Whether the stack's preview compiler answers depends on the runner, so the programmable
        // services check is held at ready: the image does not change with it. The real answer is
        // covered by "Needs attention shows the services check as the server answers it" in
        // project-admin-regressions.spec.ts.
        let healthChecks = 0;
        await page.route('**/_serverFn/**', async (route) => {
            const response = await route.fetch();
            const body = await response.text();
            if (!/"(Linux Bubblewrap|Development Docker|Supervisor)"/.test(body))
                return route.fulfill({ response, body });
            healthChecks++;
            await route.fulfill({
                response,
                body: body.replace(/"(unavailable|busy)"/g, '"ready"')
            });
        });
        await page.goto('/admin/walls');
        await page.getByPlaceholder('Search walls or what they show').fill('Test Wall 1');
        await expect(page.getByRole('link', { name: 'Test Wall 1', exact: true })).toHaveCount(1);
        await expect(page.getByText('Test Wall 1', { exact: true })).toBeVisible();
        await expect.poll(() => healthChecks).toBeGreaterThan(0);
        const attention = page.getByRole('region', { name: /Needs attention/ });
        await expect(attention.locator('[data-slot="skeleton"]')).toHaveCount(0);
        await expect(attention.getByText('Preview compiler unavailable')).toHaveCount(0);
        await waitForFonts(page);
        await expect(page).toHaveScreenshot('admin-walls.png', { stylePath });
    });
    test('Studio initializes an editable repository without changing slides @visual', async ({
        page
    }) => {
        await page.goto('/quarry');
        // Hydration gate: the scope filter responds only once the list is interactive. The admin
        // owns no project, so the list shows its empty state whatever the search.
        const mine = page.getByRole('button', { name: 'Mine', exact: true });
        await expect(async () => {
            await mine.click();
            await expect(mine).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 });
        }).toPass({ timeout: 10000 });
        await page.getByRole('button', { name: 'New project' }).first().click();
        await expect(page).toHaveURL('/quarry/projects/new');
        page.setDefaultTimeout(12000);
        const title = 'Ocean currents';
        await page.getByLabel('Name', { exact: true }).fill(title);
        await page.getByLabel(/^Organisation/).fill('Ocean Research Group');
        await page.getByLabel(/^Description/).fill('A local preview of the project workspace.');
        const format = page.getByRole('combobox', { name: 'Wall format' });
        // Administrators too choose one of the facility's displays, never a size of their own.
        await expect(format.locator('option', { hasText: 'Custom size' })).toHaveCount(0);
        await format.selectOption({ index: 1 });
        await page.getByRole('button', { name: 'Create project' }).click();
        // A new project opens in the editor on its first slide (S02, S03).
        await expect(page).toHaveURL(/\/quarry\/editor\/[0-9a-f]{24}\//);
        const project = /\/quarry\/editor\/([0-9a-f]{24})\//.exec(page.url())?.[1];
        // Code lives in Source; its starter links to Local development in Versions for Git.
        await page.goto('/quarry/projects/' + project + '/source');
        await page.getByRole('button', { name: 'Develop locally' }).click();
        await expect(page).toHaveURL(/\/versions#git$/);
        const base = '/api/projects/' + project + '/workspace/';
        const panel = page.getByRole('region', { name: 'Git repository' });
        await expect(panel).toContainText('git clone ');
        const commands = panel.getByLabel('Local preview commands');
        await expect(commands).toHaveText('cd vizzy-' + project + '\nbun install\nbun run dev');
        await panel.getByRole('button', { name: 'URL', exact: true }).click();
        await expect(panel.getByLabel('Clone instructions')).toHaveText(
            new URL('/api/projects/' + project + '/git', page.url()).href
        );
        await expect(commands).toHaveText('bun install\nbun run dev');
        await expect(panel.getByRole('button', { name: 'Edit in Studio' })).toBeVisible();
        await waitForFonts(page);
        await expect(panel).toHaveScreenshot('studio-clone.png', { stylePath });
        const initial = await (await page.request.get(base + 'tree')).json();
        await page.goBack();
        await expect(page.getByRole('button', { name: 'Develop locally' })).toBeVisible();
        await expect(page).toHaveScreenshot('studio-empty.png', { stylePath });
        await page.getByRole('button', { name: 'New file', exact: true }).click();
        await expect(page.getByLabel('File path')).toBeFocused();
        await page.getByLabel('File path').fill('../outside.ts');
        await page.keyboard.press('Enter');
        await expect(page.getByText(/Use a relative path/)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByLabel('File path')).toHaveCount(0);
        await page.getByRole('button', { name: 'Edit in Studio' }).click();
        await expect(
            page.getByRole('heading', { name: 'Add code to your presentation' })
        ).toHaveCount(0);
        const editor = page.locator('.cm-content');
        await expect(editor).toContainText(title);
        await expect(editor).toContainText('Ocean Research Group');
        await expect(page.getByText('Saved as a version', { exact: true })).toBeVisible();
        const tree = await (await page.request.get(base + 'tree')).json();
        expect(tree.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(tree.dirty).toBe(false);
        expect(tree.entries.map((entry: { path: string }) => entry.path)).toEqual([
            'elements/Welcome.tsx'
        ]);
        expect(await (await page.request.get(base + 'history')).json()).toHaveLength(1);
        for (const version of [initial.version, tree.version]) {
            const retry = await page.request.post(base + 'initialize', {
                headers: { 'x-vizzy-workspace': '1' },
                data: { version }
            });
            expect(retry.status()).toBe(409);
        }
        expect((await (await page.request.get(base + 'tree')).json()).commit).toBe(tree.commit);
        await waitForFonts(page);
        // Source no longer prints the commit; its status names the saved version instead.
        await expect(page.getByText('Saved as a version', { exact: true })).toBeVisible();
        const preview = page.locator('#code-preview');
        const ready = preview.getByText('Preview ready', { exact: true });
        // The build error bar; the empty preview also gives the reason, in a longer sentence.
        const unavailable = page.getByText('Preview compiler unavailable. You can keep editing.', {
            exact: true
        });
        // The standard Compose harness has no execution supervisor. The two-gateway
        // acceptance harness must always render the actual program.
        await expect(
            process.env.TEST_WORKSPACE_RUNNER === '1' ? ready : ready.or(unavailable)
        ).toBeVisible({ timeout: 30000 });
        if (await unavailable.isVisible()) {
            await expect(page.getByRole('button', { name: 'Retry preview' })).toBeEnabled();
            await expect(page).toHaveScreenshot('studio-code-unavailable.png', { stylePath });
        } else {
            await expect(
                page.frameLocator('iframe[title="element/Welcome"]').getByText(title)
            ).toBeVisible();
            await expect(page).toHaveScreenshot('studio-code.png', { stylePath });
        }
        const explorer = page.getByRole('complementary', { name: 'Files', exact: true });
        const widthOf = (target: typeof explorer) => target.evaluate((node) => node.clientWidth);
        const drag = async (name: string, dx: number) => {
            const handle = page.getByRole('separator', { name });
            const box = await handle.boundingBox();
            if (!box) throw Error('Missing ' + name);
            const x = box.x + box.width / 2,
                y = box.y + box.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x + dx, y, { steps: 6 });
            await page.mouse.up();
        };
        const beforeFiles = await widthOf(explorer);
        const beforePreview = await widthOf(preview);
        const originalEditor = await editor.elementHandle();
        // Widen the preview first: the wider left panel leaves the editor at its minimum width.
        await drag('Resize preview', -80);
        await expect.poll(() => widthOf(preview)).toBeGreaterThan(beforePreview + 60);
        await drag('Resize left panel', 70);
        await expect.poll(() => widthOf(explorer)).toBeGreaterThan(beforeFiles + 50);
        expect(await originalEditor!.evaluate((node) => node.isConnected)).toBe(true);
        // Hiding and showing the preview restores both resized widths.
        const [resizedPreview, resizedFiles] = [await widthOf(preview), await widthOf(explorer)];
        expect(resizedPreview).toBeGreaterThan(beforePreview);
        await preview.getByRole('button', { name: 'Hide preview', exact: true }).click();
        await expect(preview).toHaveCount(0);
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        await expect.poll(() => widthOf(preview)).toBeGreaterThanOrEqual(resizedPreview - 1);
        await expect.poll(() => widthOf(explorer)).toBeGreaterThanOrEqual(resizedFiles - 1);
        for (const width of [1280, 390]) {
            await page.setViewportSize({ width, height: width === 1280 ? 720 : 844 });
            await expect(page.getByRole('separator', { name: /Resize/ })).toHaveCount(
                width === 390 ? 0 : 2
            );
            const content = page.locator('[data-scroll-restoration-id="project-content"]');
            await expect
                .poll(() => content.evaluate((e) => e.scrollWidth - e.clientWidth))
                .toBeLessThanOrEqual(1);
            // Files toggles the left panel beside the editor; a phone stacks them instead.
            if (width === 390) {
                await expect(explorer).toBeVisible();
                await expect(editor).toBeVisible();
                continue;
            }
            const files = page.getByRole('button', { name: 'Files', exact: true });
            await files.click();
            await expect(explorer).toBeHidden();
            await expect(editor).toBeVisible();
            await files.click();
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.getByRole('button', { name: 'vite.config.ts' }).click();
        await expect(editor).toContainText('@dsi-icl/vizzy-sdk/vite');
        await page.getByRole('button', { name: 'New file', exact: true }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByLabel('File path')).toBeFocused();
        await page.getByLabel('File path').fill('vite.config.ts');
        await page.keyboard.press('Enter');
        await expect(page.getByText('This file already exists.')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByLabel('File path')).toHaveCount(0);
        const folder = page.getByRole('button', { name: 'elements', exact: true });
        await folder.press('ArrowLeft');
        await expect(folder).toHaveAttribute('aria-expanded', 'false');
        await page.getByRole('button', { name: 'New file in elements/' }).click();
        await expect(folder).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByLabel('File path')).toBeFocused();
        await page.getByLabel('File path').fill('shared/utility.ts');
        await page.keyboard.press('Enter');
        // The file tree's node, not the code tab's "Close utility.ts".
        const utility = page
            .getByRole('complementary', { name: 'Files' })
            .getByRole('button', { name: 'utility.ts', exact: true });
        await expect(utility).toHaveAttribute('aria-pressed', 'true');
        await page.getByRole('button', { name: 'Collapse folders' }).click();
        await expect(utility).toHaveCount(0);
        const filter = page.getByRole('searchbox', { name: 'Filter files' });
        await filter.fill('welcome');
        await filter.press('Enter');
        await expect(editor).toContainText(title);
        await filter.clear();
        await page.getByRole('button', { name: 'New file', exact: true }).click();
        await page.getByLabel('File type').selectOption('element');
        await page.getByLabel('Entry name').fill('OceanTemperatureAcrossTheContinentalShelf');
        await page.getByRole('button', { name: 'Create file' }).click();
        await expect(editor).toContainText('OceanTemperatureAcrossTheContinentalShelf');
        await expect(page.getByRole('button', { name: 'Save version', exact: true })).toBeEnabled();
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole('button', { name: 'Delete file' }).click();
        await page
            .getByRole('alertdialog')
            .getByRole('button', { name: 'Delete', exact: true })
            .click();
        await expect(editor).toHaveCount(0);
    });
});
