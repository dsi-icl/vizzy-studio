import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

const PUBLIC_PROJECT = 'Harness Public Project';

// Decision 12: a Gallery lists only projects made for its wall's format, for every viewer and
// from the first paint, without waiting for the socket or an administrator's session.
test('the first paint of a Gallery is its own wall, by name and format', async ({ browser }) => {
    const manifest = readHarnessManifest();
    const context = await browser.newContext({
        baseURL: manifest.baseUrl,
        javaScriptEnabled: false,
        storageState: actorStorageState('user_editor')
    });
    try {
        const page = await context.newPage();
        // The harness public project is made for 16 × 4, the Gallery wall's format.
        await page.goto(`/gallery?l=gallery&w=${manifest.fixtures.galleryWallId}`);
        await expect(page.getByText('Test Gallery Wall').first()).toBeVisible();
        await expect(page.getByRole('button', { name: PUBLIC_PROJECT })).toBeVisible();
        await expect(page.getByText('layout template')).toHaveCount(0);

        // The grid wall is 2 × 2, so the 16 × 4 project is not offered there.
        await page.goto(`/gallery?l=gallery&w=${manifest.fixtures.multiWallId}`);
        await expect(page.getByText('Test Grid Wall').first()).toBeVisible();
        await expect(page.getByText(PUBLIC_PROJECT, { exact: true })).toHaveCount(0);
    } finally {
        await context.close();
    }
});

test('a signed-out visitor signs in from the card and comes back to the Gallery', async ({
    browser
}) => {
    const manifest = readHarnessManifest();
    const context = await browser.newContext({ baseURL: manifest.baseUrl });
    try {
        const page = await context.newPage();
        const gallery = `/gallery?l=gallery&w=${manifest.fixtures.galleryWallId}`;
        await page.goto(gallery);
        await expect
            .poll(() =>
                page.evaluate(() =>
                    Boolean((window as Window & { __GALLERY_STORE__?: unknown }).__GALLERY_STORE__)
                )
            )
            .toBe(true);
        await page.getByRole('button', { name: PUBLIC_PROJECT }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByText('Sign in to show this on a wall.')).toBeVisible();
        const signIn = dialog.getByRole('link', { name: 'Sign in' });
        await expect(signIn).toHaveAttribute(
            'href',
            '/login?' + new URLSearchParams({ redirect: gallery })
        );
        await signIn.click();
        await expect(page).toHaveURL(/\/login\?redirect=/);
    } finally {
        await context.close();
    }
});
