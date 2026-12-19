import { expect, test, type Browser, type Page } from 'playwright/test';

import {
    actorStorageState,
    endGalleryPresentation,
    installDeviceIdentity,
    readHarnessManifest,
    type HarnessManifest
} from '../support/harness';

const PROJECT = 'Harness Public Project';

async function openGallery(browser: Browser, manifest: HarnessManifest, enrolled: boolean) {
    const context = await browser.newContext({
        baseURL: manifest.baseUrl,
        ...(enrolled ? {} : { storageState: actorStorageState('user_admin') })
    });
    if (enrolled)
        await installDeviceIdentity(context, {
            kind: 'gallery',
            device: manifest.devices.dev_gallery_active,
            wallId: manifest.fixtures.galleryWallId
        });
    const page = await context.newPage();
    await page.goto(`/gallery?l=gallery&w=${manifest.fixtures.galleryWallId}&c=0&r=0`);
    await expect
        .poll(() =>
            page.evaluate(() =>
                Boolean(
                    (window as Window & { __GALLERY_ENGINE__?: unknown }).__GALLERY_ENGINE__ &&
                    (window as Window & { __GALLERY_STORE__?: unknown }).__GALLERY_STORE__
                )
            )
        )
        .toBe(true);
    if (enrolled)
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        (
                            window as Window & {
                                __GALLERY_STORE__?: { getState(): { isEnrolledDevice?: boolean } };
                            }
                        ).__GALLERY_STORE__?.getState().isEnrolledDevice === true
                )
            )
            .toBe(true);
    return page;
}

/** The card's own title, as drawn: shared-element morphs can leave it transparent. */
function cardTitleOpacity(page: Page) {
    return page
        .getByRole('button', { name: PROJECT })
        .getByText(PROJECT, { exact: true })
        .evaluate((title) => getComputedStyle(title).opacity);
}

// Flow review 13: ending a presentation restores its card, and the other Gallery is told.
test('ending a presentation restores its card and tells the other Gallery', async ({ browser }) => {
    test.setTimeout(90_000);
    const manifest = readHarnessManifest();
    const here = await openGallery(browser, manifest, true);
    const other = await openGallery(browser, manifest, false);
    try {
        await here.evaluate((wallId) => {
            (
                window as Window & { __GALLERY_ENGINE__?: { unbindWall: (id: string) => void } }
            ).__GALLERY_ENGINE__?.unbindWall(wallId);
        }, manifest.fixtures.galleryWallId);

        await here.getByRole('button', { name: PROJECT }).click();
        await here.getByRole('button', { name: 'Show on wall' }).click();
        await expect(here.locator('iframe[title="Controller for ' + PROJECT + '"]')).toBeVisible({
            timeout: 20_000
        });
        await expect(other.getByText('Presenting', { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });
        // Flow review 14: the Gallery that follows opens straight to full screen, titled at once.
        const otherTitle = other.getByRole('heading', { name: PROJECT });
        await expect(otherTitle).toBeVisible({ timeout: 20_000 });
        await expect
            .poll(() => otherTitle.evaluate((title) => getComputedStyle(title).opacity))
            .toBe('1');

        await endGalleryPresentation(here);
        await expect(here.getByText('Presentation ended', { exact: true })).toBeVisible();
        await expect.poll(() => cardTitleOpacity(here), { timeout: 10_000 }).toBe('1');

        await expect(other.getByText('Presentation ended elsewhere')).toBeVisible({
            timeout: 20_000
        });
        await expect(here.getByText('Presentation ended elsewhere')).toHaveCount(0);
        await expect.poll(() => cardTitleOpacity(other), { timeout: 10_000 }).toBe('1');
    } finally {
        await here.context().close();
        await other.context().close();
    }
});
