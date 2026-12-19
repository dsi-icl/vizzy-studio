import { expect, test, type BrowserContext, type Page } from 'playwright/test';

import {
    endGalleryPresentation,
    installDeviceIdentity,
    readHarnessManifest,
    waitForWallBusReady,
    waitForWallCleared,
    waitForWallHydrated,
    type HarnessDevice
} from '../support/harness';

const PROJECT = 'Harness Public Project';

type Marked = Window & { __notReloaded?: boolean };
const mark = (page: Page) => page.evaluate(() => ((window as Marked).__notReloaded = true));
const marked = (page: Page) => page.evaluate(() => (window as Marked).__notReloaded === true);

// Decision 98: the standalone controller keeps Refresh and Hold to end (prototype D07). Both act
// on its own wall only, with the Gallery's server checks (decision 94); another wall is refused.
test('the standalone controller refreshes and ends its own wall only', async ({ browser }) => {
    test.setTimeout(150_000);
    const manifest = readHarnessManifest();
    const own = manifest.fixtures.controllerWallId;
    const other = manifest.fixtures.galleryWallId;
    const contexts: BrowserContext[] = [];
    const presenting = new Map<Page, Page>();

    const open = async (
        kind: 'wall' | 'controller' | 'gallery',
        device: HarnessDevice,
        wallId: string
    ) => {
        const context = await browser.newContext({ baseURL: manifest.baseUrl });
        contexts.push(context);
        await installDeviceIdentity(context, { kind, device, wallId });
        return context.newPage();
    };
    const present = async (gallery: Page, wall: Page, wallId: string) => {
        await gallery.goto(`/gallery?w=${wallId}&c=0&r=0&enroll`);
        await gallery
            .locator('button[aria-haspopup="dialog"]')
            .filter({ hasText: PROJECT })
            .click();
        await gallery.getByRole('button', { name: 'Show on wall' }).click();
        presenting.set(gallery, wall);
        await waitForWallHydrated(wall, { source: 'gallery', foregroundLayerCount: 6 });
    };

    try {
        const ownWall = await open('wall', manifest.devices.dev_wall_controller!, own);
        const otherWall = await open('wall', manifest.devices.dev_wall_gallery!, other);
        await Promise.all([
            ownWall.goto(`/wall?w=${own}&c=0&r=0`),
            otherWall.goto(`/wall?w=${other}&c=0&r=0`)
        ]);
        await Promise.all([waitForWallBusReady(ownWall), waitForWallBusReady(otherWall)]);

        // The same project on both walls: Refresh must still reload only the controller's own.
        const ownGallery = await open('gallery', manifest.devices.dev_gallery_controller!, own);
        const otherGallery = await open('gallery', manifest.devices.dev_gallery_active!, other);
        await present(ownGallery, ownWall, own);
        await present(otherGallery, otherWall, other);

        const controller = await open('controller', manifest.devices.dev_controller_visual!, own);
        // Redirects the controller's own Refresh and End to the other wall, as a tampered page.
        let redirect = false;
        await controller.routeWebSocket(/\/bus(\?|$)/, (client) => {
            const server = client.connectToServer();
            client.onMessage((message) => {
                if (redirect && typeof message === 'string') {
                    const data = JSON.parse(message) as { type?: string; wallId?: string };
                    if ((data.type === 'reboot' || data.type === 'unbind_wall') && data.wallId)
                        return server.send(JSON.stringify({ ...data, wallId: other }));
                }
                server.send(message);
            });
        });
        await controller.goto(`/controller?w=${own}&c=0&r=0`);
        await expect(controller.getByRole('button', { name: 'Rendering baseline' })).toBeVisible({
            timeout: 20_000
        });
        const refresh = controller.getByRole('button', { name: 'Refresh screens' });
        const hold = controller.getByRole('button', { name: 'Hold to end the presentation' });
        await expect(refresh).toBeVisible();
        await expect(hold).toBeVisible();
        // There is no Gallery to minimise to.
        await expect(controller.getByRole('button', { name: 'Minimise' })).toHaveCount(0);

        // Refresh reloads the controller's own wall, and not the other wall showing the same.
        await Promise.all([mark(ownWall), mark(otherWall)]);
        await refresh.click();
        await expect.poll(() => marked(ownWall).catch(() => true), { timeout: 15_000 }).toBe(false);
        await waitForWallHydrated(ownWall, { source: 'gallery', foregroundLayerCount: 6 });
        await otherWall.waitForTimeout(2_000);
        expect(await marked(otherWall)).toBe(true);

        // The server refuses the same actions aimed at another wall: nothing reloads or ends.
        await mark(ownWall);
        redirect = true;
        await refresh.click();
        const holdFor = async (ms: number) => {
            await hold.hover();
            await controller.mouse.down();
            await controller.waitForTimeout(ms);
            await controller.mouse.up();
        };
        await holdFor(1_600);
        await otherWall.waitForTimeout(3_000);
        expect(await marked(otherWall)).toBe(true);
        expect(await marked(ownWall)).toBe(true);
        await waitForWallHydrated(otherWall, { source: 'gallery', foregroundLayerCount: 6 });
        await waitForWallHydrated(ownWall, { source: 'gallery', foregroundLayerCount: 6 });
        redirect = false;

        // Hold to end ends the presentation on the controller's own wall only.
        await holdFor(1_600);
        await expect(controller.getByText('Presentation ended')).toBeVisible();
        await expect(controller.getByText('Nothing to control just yet')).toBeVisible({
            timeout: 20_000
        });
        await waitForWallCleared(ownWall);
        presenting.delete(ownGallery);
        await waitForWallHydrated(otherWall, { source: 'gallery', foregroundLayerCount: 6 });
    } finally {
        // Cleanup only: a failure has already been reported.
        for (const [gallery, wall] of presenting)
            await endGalleryPresentation(gallery)
                .then(() => waitForWallCleared(wall))
                .catch(() => {});
        await Promise.all(contexts.map((context) => context.close()));
    }
});
