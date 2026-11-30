import { execFileSync } from 'node:child_process';

import { expect, test, type FrameLocator } from 'playwright/test';

import {
    actorStorageState,
    installDeviceIdentity,
    readHarnessManifest,
    waitForWallBusReady
} from '../support/harness';

test.use({ ignoreHTTPSErrors: true });
test.skip(!!process.env.CI, 'Browser pilot is run manually');

async function expectDemo(frame: FrameLocator, surface: 'screen' | 'control') {
    const body = frame.locator('body');
    await expect(body).toHaveAttribute('data-surface', surface);
    await expect(body).toHaveAttribute('data-opaque', 'true');
    await expect(body).toHaveAttribute('data-asset', 'loaded');
    await expect(body).toHaveAttribute('data-api', 'true');
    await expect(body).toHaveAttribute('data-ws', 'ready');
}

test('@cross-browser Serve gateway loads wall, controller, and both admin previews', async ({
    browser
}) => {
    test.setTimeout(120_000);
    const manifest = readHarnessManifest();
    test.skip(new URL(manifest.baseUrl).protocol !== 'https:', 'Serve pilot requires HTTPS');
    const projectId = manifest.fixtures.serveDemoProjectId;
    const wallId = manifest.fixtures.galleryWallId;
    const wallContext = await browser.newContext({
        baseURL: manifest.baseUrl,
        ignoreHTTPSErrors: true
    });
    const galleryContext = await browser.newContext({
        baseURL: manifest.baseUrl,
        ignoreHTTPSErrors: true
    });
    const adminContext = await browser.newContext({
        baseURL: manifest.baseUrl,
        ignoreHTTPSErrors: true,
        storageState: actorStorageState('user_admin')
    });

    try {
        expect((await adminContext.request.get(`/serve/${projectId}/screen`)).status()).toBe(403);
        await installDeviceIdentity(wallContext, {
            kind: 'wall',
            device: manifest.devices.dev_wall_gallery,
            wallId
        });
        await installDeviceIdentity(galleryContext, {
            kind: 'gallery',
            device: manifest.devices.dev_gallery_active,
            wallId
        });

        const wallPage = await wallContext.newPage();
        const galleryPage = await galleryContext.newPage();
        await Promise.all([
            wallPage.goto(`/wall?w=${wallId}&c=0&r=0`),
            galleryPage.goto(`/gallery?w=${wallId}&c=0&r=0&enroll`)
        ]);
        await waitForWallBusReady(wallPage);
        await galleryPage
            .locator('button[aria-haspopup="dialog"]')
            .filter({ hasText: 'Harness Serve Demo' })
            .click();
        await galleryPage.getByRole('button', { name: 'Load project' }).click();

        const wallIframe = wallPage.locator('iframe[title="Custom Render Wall"]');
        await expect(wallIframe).toHaveAttribute('src', /\/serve\/.+\/screen\?/);
        await expectDemo(wallPage.frameLocator('iframe[title="Custom Render Wall"]'), 'screen');

        const controllerIframe = galleryPage.locator(
            'iframe[title="Controller for Harness Serve Demo"]'
        );
        await expect(controllerIframe).toHaveAttribute('src', /\/serve\/.+\/control\?/);
        await expectDemo(
            galleryPage.frameLocator('iframe[title="Controller for Harness Serve Demo"]'),
            'control'
        );

        const adminPage = await adminContext.newPage();
        await adminPage.goto(`/quarry/projects/${projectId}`);
        for (const entry of ['screen', 'control'] as const) {
            const popupPromise = adminContext.waitForEvent('page');
            await adminPage
                .getByRole('button', {
                    name: entry === 'screen' ? 'Preview screen' : 'Preview controller'
                })
                .click();
            const popup = await popupPromise;
            await expect(popup).toHaveURL(new RegExp(`/serve/${projectId}/${entry}\\?`));
            const body = popup.locator('body');
            await expect(body).toHaveAttribute('data-opaque', 'true');
            await expect(body).toHaveAttribute('data-asset', 'loaded');
            await expect(body).toHaveAttribute('data-api', 'true');
            await expect(body).toHaveAttribute('data-ws', 'ready');
            await popup.close();
        }
    } finally {
        await Promise.all([wallContext.close(), galleryContext.close(), adminContext.close()]);
    }
});

test('Serve gateway restores a wall and signed preview after a web restart', async ({
    browser
}) => {
    test.skip(!process.env.SERVE_PILOT_RESTART, 'Run only in the isolated Serve pilot stack');
    test.setTimeout(120_000);
    const manifest = readHarnessManifest();
    test.skip(new URL(manifest.baseUrl).protocol !== 'https:', 'Serve pilot requires HTTPS');
    const projectId = manifest.fixtures.serveDemoProjectId;
    const wallId = manifest.fixtures.galleryWallId;
    const wallContext = await browser.newContext({
        baseURL: manifest.baseUrl,
        ignoreHTTPSErrors: true
    });
    const galleryContext = await browser.newContext({
        baseURL: manifest.baseUrl,
        ignoreHTTPSErrors: true
    });
    const adminContext = await browser.newContext({
        baseURL: manifest.baseUrl,
        ignoreHTTPSErrors: true,
        storageState: actorStorageState('user_admin')
    });

    try {
        await installDeviceIdentity(wallContext, {
            kind: 'wall',
            device: manifest.devices.dev_wall_gallery,
            wallId
        });
        await installDeviceIdentity(galleryContext, {
            kind: 'gallery',
            device: manifest.devices.dev_gallery_active,
            wallId
        });
        const wallPage = await wallContext.newPage();
        const galleryPage = await galleryContext.newPage();
        await Promise.all([
            wallPage.goto(`/wall?w=${wallId}&c=0&r=0`),
            galleryPage.goto(`/gallery?w=${wallId}&c=0&r=0&enroll`)
        ]);
        await waitForWallBusReady(wallPage);
        await galleryPage.evaluate((id) => {
            const engine = (
                window as Window & {
                    __GALLERY_ENGINE__?: { unbindWall: (wallId: string) => void };
                }
            ).__GALLERY_ENGINE__;
            engine?.unbindWall(id);
        }, wallId);
        await galleryPage
            .locator('button[aria-haspopup="dialog"]')
            .filter({ hasText: 'Harness Serve Demo' })
            .click();
        await galleryPage.getByRole('button', { name: 'Load project' }).click();
        await expectDemo(wallPage.frameLocator('iframe[title="Custom Render Wall"]'), 'screen');

        const adminPage = await adminContext.newPage();
        await adminPage.goto(`/quarry/projects/${projectId}`);
        const popupPromise = adminContext.waitForEvent('page');
        await adminPage.getByRole('button', { name: 'Preview screen' }).click();
        const previewPage = await popupPromise;
        await expect(previewPage.locator('body')).toHaveAttribute('data-api', 'true');

        execFileSync(
            'docker',
            [
                'compose',
                '-f',
                'docker-compose.test.yml',
                '-f',
                'docker-compose.serve-pilot.yml',
                'restart',
                'web'
            ],
            { stdio: 'pipe', timeout: 30_000 }
        );
        await expect
            .poll(async () => (await adminContext.request.get('/')).status(), { timeout: 30_000 })
            .toBe(200);
        await Promise.all([wallPage.reload(), galleryPage.reload(), previewPage.reload()]);
        await waitForWallBusReady(wallPage);
        await expectDemo(wallPage.frameLocator('iframe[title="Custom Render Wall"]'), 'screen');
        await expect(previewPage.locator('body')).toHaveAttribute('data-opaque', 'true');
        await expect(previewPage.locator('body')).toHaveAttribute('data-api', 'true');
        await expect(previewPage.locator('body')).toHaveAttribute('data-ws', 'ready');
        await expectDemo(
            galleryPage.frameLocator('iframe[title="Controller for Harness Serve Demo"]'),
            'control'
        );
    } finally {
        await Promise.all([wallContext.close(), galleryContext.close(), adminContext.close()]);
    }
});
