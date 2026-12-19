import { expect, test } from 'playwright/test';

import { installDeviceIdentity, readHarnessManifest } from '../support/harness';

// Until the wall's state arrives, the controller says it is connecting. It must never guess the
// wall idle, which would contradict a Gallery that is presenting (flow review 15).
test('a controller waits for the wall instead of calling it idle', async ({ browser }) => {
    const manifest = readHarnessManifest();
    const context = await browser.newContext({ baseURL: manifest.baseUrl });
    try {
        await installDeviceIdentity(context, {
            kind: 'controller',
            device: manifest.devices.dev_controller_active,
            wallId: manifest.fixtures.galleryWallId
        });
        const page = await context.newPage();
        const held: Array<() => void> = [];
        let holding = true;
        await page.routeWebSocket(/\/bus(\?|$)/, (client) => {
            const server = client.connectToServer();
            server.onMessage((message) => {
                if (holding) held.push(() => client.send(message));
                else client.send(message);
            });
        });
        await page.goto(`/controller?w=${manifest.fixtures.galleryWallId}`);
        await expect(page.getByText('Connecting to wall…')).toBeVisible();
        // Longer than any fallback guess: the page still waits for the wall.
        await page.waitForTimeout(3000);
        await expect(page.getByText('Connecting to wall…')).toBeVisible();
        await expect(page.getByText('Nothing to control just yet')).toHaveCount(0);

        holding = false;
        for (const release of held.splice(0)) release();
        await expect(page.getByText('Connecting to wall…')).toHaveCount(0, { timeout: 15_000 });
    } finally {
        await context.close();
    }
});
