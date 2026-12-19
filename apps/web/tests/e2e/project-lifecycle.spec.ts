import { expect, test, type BrowserContext } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });

test('create, publish, rename, and archive transitions update the public gallery', async ({
    browser,
    page: adminPage
}, testInfo) => {
    test.setTimeout(90_000);
    const manifest = readHarnessManifest();
    let guestContext: BrowserContext | null = null;
    const originalName = `Harness Lifecycle ${testInfo.retry}-${Date.now()}`;
    const renamedName = `${originalName} Renamed`;

    try {
        guestContext = await browser.newContext({
            baseURL: manifest.baseUrl,
            viewport: { width: 1440, height: 900 },
            deviceScaleFactor: 1,
            colorScheme: 'light',
            locale: 'en-GB',
            timezoneId: 'Europe/London',
            reducedMotion: 'reduce'
        });
        const galleryPage = await guestContext.newPage();

        await adminPage.goto('/quarry');
        // Hydration gate: the scope filter responds only once the list is interactive. The admin
        // owns no project, so the list shows its empty state whatever the search.
        const mine = adminPage.getByRole('button', { name: 'Mine', exact: true });
        await expect(async () => {
            await mine.click();
            await expect(mine).toHaveAttribute('aria-pressed', 'true', { timeout: 1_000 });
        }).toPass({ timeout: 10_000, intervals: [50, 100, 250] });
        await adminPage.getByRole('button', { name: 'New project' }).first().click();
        await expect(adminPage).toHaveURL('/quarry/projects/new');

        const createButton = adminPage.getByRole('button', { name: 'Create project' });
        const createNameInput = adminPage.getByLabel('Name', { exact: true });
        const createAuthorInput = adminPage.getByLabel(/^Organisation/);
        const createDescriptionInput = adminPage.getByLabel(/^Description/);
        await createNameInput.fill(originalName);
        await createAuthorInput.fill('Harness Lifecycle Org');
        await createDescriptionInput.fill('Project created by the lifecycle browser test.');
        await adminPage.getByRole('radio', { name: /^Listed/ }).check();
        await adminPage.getByRole('combobox', { name: 'Wall format' }).selectOption({ index: 1 });
        await expect(createNameInput).toHaveValue(originalName);
        await expect(createAuthorInput).toHaveValue('Harness Lifecycle Org');
        await expect(createDescriptionInput).toHaveValue(
            'Project created by the lifecycle browser test.'
        );
        await createButton.click();
        // A new project opens in the editor on its first slide (S02, S03).
        await expect(adminPage).toHaveURL(/\/quarry\/editor\/[0-9a-f]{24}\//);
        await expect(adminPage.getByText('Project created').last()).toBeVisible();
        const projectId = /\/quarry\/editor\/([0-9a-f]{24})\//.exec(adminPage.url())?.[1];
        if (!projectId) throw new Error('Created project ID was not present in the URL');

        await galleryPage.goto('/gallery');
        await expect(galleryPage.getByText(originalName, { exact: true })).toBeHidden();

        // The editor opened on the default format's first slide.
        await expect(adminPage).toHaveURL(
            new RegExp(`/quarry/editor/${projectId}/[0-9a-f]{24}/[^/?]+(\\?.*)?$`)
        );
        await expect(adminPage.getByText('Loading slide...')).toBeHidden();
        // Only saved versions are published (decision 91): save one before publishing.
        await adminPage.getByRole('button', { name: 'Save version' }).click();
        await adminPage.getByRole('dialog').getByRole('button', { name: 'Save version' }).click();
        await expect(adminPage.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 });

        // Releases are published and unpublished per format from Versions (decision 61).
        await adminPage.goto(`/quarry/projects/${projectId}/versions`);
        const releases = adminPage.getByRole('region', { name: 'Releases' });
        const publish = async () => {
            await releases.getByRole('button', { name: 'Publish…', exact: true }).click();
            const dialog = adminPage.getByRole('dialog', { name: /^Publish / });
            await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
            await expect(dialog).toHaveCount(0);
            await expect(releases.getByRole('button', { name: 'Unpublish…' })).toBeVisible({
                timeout: 15_000
            });
        };
        await expect(releases).toContainText('No release published');
        await publish();
        // The release number is stored at publish, one sequence per format (decision 92).
        await expect(releases).toContainText('Release 1 (Version 1) in the Gallery');
        await galleryPage.reload();
        await expect(galleryPage.getByText(originalName, { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });

        await releases.getByRole('button', { name: 'Unpublish…' }).click();
        await adminPage
            .getByRole('alertdialog')
            .getByRole('button', { name: 'Unpublish', exact: true })
            .click();
        await expect(releases).toContainText('No release published', { timeout: 15_000 });
        await galleryPage.reload();
        await expect(galleryPage.getByText(originalName, { exact: true })).toBeHidden({
            timeout: 20_000
        });

        await publish();
        await galleryPage.reload();
        await expect(galleryPage.getByText(originalName, { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });

        // Overview saves its details as they are typed.
        await adminPage.goto(`/quarry/projects/${projectId}`);
        const nameInput = adminPage.getByLabel('Name', { exact: true });
        await expect(nameInput).toHaveValue(originalName);
        await nameInput.fill(renamedName);
        await expect(adminPage.getByRole('heading', { name: renamedName, level: 1 })).toBeVisible({
            timeout: 15_000
        });
        await expect(adminPage.getByText('Saved just now')).toBeVisible({ timeout: 15_000 });
        await galleryPage.reload();
        await expect(galleryPage.getByText(renamedName, { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });
        await expect(galleryPage.getByText(originalName, { exact: true })).toBeHidden();

        await adminPage.goto('/quarry');
        const more = adminPage.getByRole('button', { name: 'More for ' + renamedName });
        await expect(more).toBeVisible();
        await more.click();
        await adminPage.getByRole('menuitem', { name: 'Archive' }).click();
        await expect(adminPage.getByText('Project archived').last()).toBeVisible();
        await expect(more).toBeHidden();
        await galleryPage.reload();
        await expect(galleryPage.getByText(renamedName, { exact: true })).toBeHidden({
            timeout: 20_000
        });
    } finally {
        await guestContext?.close();
    }
});
