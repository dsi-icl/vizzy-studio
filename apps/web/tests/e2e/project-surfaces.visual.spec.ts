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
        await page.goto('/admin/walls');
        await expect(async () => {
            await page.getByPlaceholder('Search walls').fill('Test Wall 1');
            await expect(page.locator('tbody tr')).toHaveCount(1, { timeout: 1000 });
        }).toPass({ timeout: 10000 });
        await expect(page.getByText('Test Wall 1', { exact: true })).toBeVisible();
        await waitForFonts(page);
        await expect(page).toHaveScreenshot('admin-walls.png', { stylePath });
    });
    test('Studio initializes an editable repository without changing slides @visual', async ({
        page
    }) => {
        await page.goto('/quarry');
        await expect(async () => {
            await page.getByPlaceholder('Search projects...').fill('__visual_ready__');
            await expect(page.getByText('No projects found')).toBeVisible({ timeout: 1000 });
        }).toPass({ timeout: 10000 });
        await page.getByRole('button', { name: 'New project' }).click();
        await expect(page).toHaveURL('/quarry/projects/new');
        page.setDefaultTimeout(12000);
        const title = 'Ocean currents';
        await page.getByLabel('Name / Full Title *').fill(title);
        await page.getByLabel('Author / Organisation *').fill('Ocean Research Group');
        await page.getByLabel('Description *').fill('A local preview of the project workspace.');
        await page.getByRole('button', { name: 'Create project' }).click();
        await expect(page).toHaveURL(/\/quarry\/projects\/[0-9a-f]{24}$/);
        const project = new URL(page.url()).pathname.split('/').at(-1);
        await page.getByRole('button', { name: 'Clone repository' }).click();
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
        await expect(panel.getByRole('button', { name: 'Create starter in Studio' })).toBeVisible();
        await waitForFonts(page);
        await expect(panel).toHaveScreenshot('studio-clone.png', { stylePath });
        const initial = await (await page.request.get(base + 'tree')).json();
        await panel.getByRole('button', { name: 'Create starter in Studio' }).click();
        await expect(panel).toHaveCount(0);
        const editor = page.locator('.cm-content');
        await expect(editor).toContainText(title);
        await expect(editor).toContainText('Ocean Research Group');
        await expect(page.getByText('Saved draft', { exact: true })).toBeVisible();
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
        await expect(page).toHaveScreenshot('studio-code.png', { stylePath });
        await page.getByRole('button', { name: 'vite.config.ts' }).click();
        await expect(editor).toContainText('@dsi-icl/vizzy-sdk/vite');
        await page.getByRole('button', { name: 'Git access' }).click();
        await expect(commands).toContainText('bun run dev');
        await expect(panel.getByRole('button', { name: 'Create starter in Studio' })).toHaveCount(
            0
        );
    });
});
