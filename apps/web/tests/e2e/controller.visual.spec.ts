import { resolve } from 'node:path';

import { expect, test, type BrowserContext, type Page } from 'playwright/test';

import {
    endGalleryPresentation,
    installDeviceIdentity,
    readHarnessManifest,
    waitForCanvasReady,
    waitForFonts,
    waitForWallBusReady,
    waitForWallCleared,
    waitForWallHydrated
} from '../support/harness';

const screenshotStyle = resolve(process.cwd(), 'apps/web/tests/visual.css');

test('controller renders the canonical bound composition @visual', async ({ browser }) => {
    test.setTimeout(90_000);
    const manifest = readHarnessManifest();
    const contexts: BrowserContext[] = [];
    // Set while the Gallery presents on the shared controller wall, so a failure cannot leave
    // the wall bound for a retry or a later spec.
    let presenting: { gallery: Page; wall: Page } | null = null;

    const createContext = async () => {
        const context = await browser.newContext({
            baseURL: manifest.baseUrl,
            viewport: { width: 1440, height: 900 },
            deviceScaleFactor: 1,
            colorScheme: 'light',
            locale: 'en-GB',
            timezoneId: 'Europe/London',
            reducedMotion: 'reduce'
        });
        contexts.push(context);
        return context;
    };

    try {
        const wallContext = await createContext();
        await installDeviceIdentity(wallContext, {
            kind: 'wall',
            device: manifest.devices.dev_wall_controller,
            wallId: manifest.fixtures.controllerWallId
        });
        const wallPage = await wallContext.newPage();

        const controllerContext = await createContext();
        await installDeviceIdentity(controllerContext, {
            kind: 'controller',
            device: manifest.devices.dev_controller_visual,
            wallId: manifest.fixtures.controllerWallId
        });
        const controllerPage = await controllerContext.newPage();

        const galleryContext = await createContext();
        await installDeviceIdentity(galleryContext, {
            kind: 'gallery',
            device: manifest.devices.dev_gallery_controller,
            wallId: manifest.fixtures.controllerWallId
        });
        const galleryPage = await galleryContext.newPage();

        await Promise.all([
            wallPage.goto(`/wall?w=${manifest.fixtures.controllerWallId}&c=0&r=0`),
            controllerPage.goto(`/controller?w=${manifest.fixtures.controllerWallId}&c=0&r=0`),
            galleryPage.goto(`/gallery?w=${manifest.fixtures.controllerWallId}&c=0&r=0&enroll`)
        ]);
        await waitForWallBusReady(wallPage);
        await expect(controllerPage.getByText('Nothing to control just yet')).toBeVisible({
            timeout: 15_000
        });
        await expect(
            galleryPage.getByText('Harness Public Project', { exact: true }).first()
        ).toBeVisible();

        await galleryPage
            .locator('button[aria-haspopup="dialog"]')
            .filter({ hasText: 'Harness Public Project' })
            .click();
        await galleryPage.getByRole('button', { name: 'Show on wall' }).click();
        presenting = { gallery: galleryPage, wall: wallPage };

        await waitForWallHydrated(wallPage, { source: 'gallery', foregroundLayerCount: 6 });
        const canonicalSlide = controllerPage.getByRole('button', {
            name: 'Rendering baseline'
        });
        await expect(canonicalSlide).toBeVisible({ timeout: 20_000 });
        await waitForFonts(controllerPage);
        await waitForCanvasReady(controllerPage, '.konvajs-content canvas');
        await expect(canonicalSlide).toHaveAttribute('aria-current', 'true');

        await expect(controllerPage).toHaveScreenshot('controller-display.png', {
            stylePath: screenshotStyle
        });

        await endGalleryPresentation(galleryPage);
        presenting = null;
        await expect(controllerPage.getByText('Nothing to control just yet')).toBeVisible({
            timeout: 20_000
        });
        await waitForWallCleared(wallPage);
    } finally {
        // Cleanup only: the test has already failed, and that error is the one reported.
        if (presenting) {
            const { gallery, wall } = presenting;
            await endGalleryPresentation(gallery)
                .then(() => waitForWallCleared(wall))
                .catch(() => {});
        }
        await Promise.all(contexts.map((context) => context.close()));
    }
});
