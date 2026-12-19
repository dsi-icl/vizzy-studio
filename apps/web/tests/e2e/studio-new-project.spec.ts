import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

test('a new project shows its missing fields, opens in the editor and can branch at once', async ({
    page
}) => {
    test.setTimeout(120_000);
    await page.goto('/quarry/projects/new');
    const create = page.getByRole('button', { name: 'Create project' });
    await expect(create).toBeEnabled();

    // Create stays enabled; pressing it takes the person to the first missing field.
    await create.click();
    const name = page.getByRole('textbox', { name: 'Name' });
    await expect(name).toBeFocused();
    await expect(page.getByText('Give the project a name.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose from media' })).toHaveCount(0);

    // Prototype S02 (finding 21): a name, where to start from and a format; the rest can wait.
    await expect(page.getByText('Say who made it.')).toHaveCount(0);
    const start = page.getByRole('radiogroup', { name: 'Start from' });
    await expect(start.getByRole('radio', { name: 'Blank' })).toBeChecked();
    await start.getByRole('radio', { name: 'Push from your computer' }).check();
    await expect(page.getByText('Versions shows the commands.', { exact: false })).toBeVisible();

    // Not "new project": the editor's list would name its menu "More for … new project …".
    const title = 'flow-check created ' + Date.now();
    await name.fill(title);

    // Decision 104: a title alone creates nothing; the format comes from the facility's walls.
    await create.click();
    const format = page.getByRole('combobox', { name: 'Wall format' });
    await expect(format).toBeFocused();
    await expect(page.getByText('Choose a wall format.')).toBeVisible();
    await expect(page).toHaveURL('/quarry/projects/new');
    // Only the facility's displays are offered, to everyone; none can be given a size of its own.
    await expect(format.locator('option', { hasText: 'Custom size' })).toHaveCount(0);
    await format.selectOption({ index: 1 });
    await expect(page.getByText('Choose a wall format.')).toHaveCount(0);
    await create.click();

    // A new project has nothing to resume: it opens in the editor.
    await expect(page).toHaveURL(/\/quarry\/editor\/[a-f0-9]{24}\//, { timeout: 30_000 });
    const projectId = /\/quarry\/editor\/([a-f0-9]{24})\//.exec(page.url())![1];

    // A project without code still branches: Vizzy starts its Git repository (decision 3).
    await page.goto('/quarry/projects/' + projectId + '/versions');
    await page.getByRole('button', { name: 'New branch' }).click();
    const dialog = page.getByRole('dialog', { name: 'New branch' });
    await dialog.getByRole('textbox', { name: 'Name' }).fill('flow-check/topic');
    await expect(dialog.getByRole('button', { name: 'Create branch' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Create branch' }).click();
    await expect(page.getByRole('region', { name: 'History of flow-check/topic' })).toBeVisible({
        timeout: 30_000
    });
});

test('an editor who may not publish is offered Ask to publish', async ({ page }) => {
    const { editorProjectId } = readHarnessManifest().fixtures;
    await page.goto('/quarry/projects/' + editorProjectId + '/versions');
    await page.getByRole('button', { name: 'Publish…' }).first().click();
    const dialog = page.getByRole('dialog', { name: /^Publish / });
    await expect(
        dialog.getByText('Operators, administrators and trusted publishers publish releases.')
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Ask to publish' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0);
    await expect(dialog.getByText('Ask the project owner')).toHaveCount(0);
});
