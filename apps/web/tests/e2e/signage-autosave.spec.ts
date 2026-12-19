import { expect, test, type Page } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

// The owner's loop editor saves as they go (GAL-63/69): leaving saves what is waiting, and a save
// made from an older copy of the loop is refused and said so.

async function newLoop(page: Page, name: string) {
    await page.goto('/quarry/signage');
    await page.getByRole('button', { name: 'New loop' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New loop' });
    await dialog.getByLabel('Name').fill(name);
    const wall = dialog.getByLabel('Wall');
    await expect(wall.locator('option:not([value=""])').first()).toBeAttached();
    await wall.selectOption({ index: 1 });
    await dialog.getByRole('button', { name: 'Create loop' }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: 20_000 });
    return page.url();
}

async function rename(page: Page, name: string) {
    await page.getByRole('button', { name: 'Loop actions' }).click();
    await page.getByRole('menuitem', { name: 'Rename…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Rename loop' });
    await dialog.getByLabel('Name').fill(name);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('leaving the loop editor at once still saves the last edit (signage autosave: flush)', async ({
    browser
}) => {
    const manifest = readHarnessManifest();
    const context = await browser.newContext({
        baseURL: manifest.baseUrl,
        storageState: actorStorageState('user_editor')
    });
    try {
        const page = await context.newPage();
        const url = await newLoop(page, `Flush loop ${Date.now()}`);
        const renamed = `Flushed ${Date.now()}`;
        await rename(page, renamed);
        // Leave well inside the save delay.
        await page.getByRole('link', { name: 'Signage loops' }).click();
        await expect(page.getByRole('heading', { name: 'Signage loops' })).toBeVisible();
        await expect(page.getByText(renamed)).toBeVisible({ timeout: 10_000 });
        await page.goto(url);
        await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible();
    } finally {
        await context.close();
    }
});

test('a save from an older copy of the loop is refused and said so (signage autosave: ordering)', async ({
    browser
}) => {
    const manifest = readHarnessManifest();
    const context = await browser.newContext({
        baseURL: manifest.baseUrl,
        storageState: actorStorageState('user_editor')
    });
    try {
        const first = await context.newPage();
        const url = await newLoop(first, `Stale loop ${Date.now()}`);
        const second = await context.newPage();
        await second.goto(url);
        await expect(second.getByText('Changes save as you go')).toBeVisible();

        await rename(first, 'Renamed in the first tab');
        await expect(first.getByText(/^Saved \d\d:\d\d$/)).toBeVisible({ timeout: 10_000 });

        await rename(second, 'Renamed in the second tab');
        await expect(second.getByText('Not saved: changed elsewhere')).toBeVisible({
            timeout: 10_000
        });
        await expect(second.getByRole('button', { name: 'Reload' })).toBeVisible();

        // The first tab's change stands.
        await first.reload();
        await expect(
            first.getByRole('heading', { level: 1, name: 'Renamed in the first tab' })
        ).toBeVisible();
    } finally {
        await context.close();
    }
});
