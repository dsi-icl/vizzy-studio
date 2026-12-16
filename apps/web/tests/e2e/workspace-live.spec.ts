import { test, expect } from 'playwright/test';

import { actorStorageState, readHarnessManifest, installDeviceIdentity } from '../support/harness';
test.use({ storageState: actorStorageState('user_admin') });
test('live code survives a bad edit and follows two gateways without publishing', async ({
    page,
    browser
}) => {
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' || !process.env.TEST_SECOND_GATEWAY,
        'Disposable two gateway test'
    );
    test.setTimeout(65000);
    page.setDefaultTimeout(8500);
    const manifest = readHarnessManifest();
    const {
        multiWallProjectId: id,
        multiWallCommitId: commit,
        multiWallSlideId: slide
    } = manifest.fixtures;
    const base = '/api/projects/' + id + '/workspace/';
    const tree = async () => (await page.request.get(base + 'tree')).json();
    const code = (text: string) =>
        "import { defineElement,h } from '@dsi-icl/vizzy-sdk'\nexport default defineElement(()=> <main>" +
        text +
        '</main>)';
    const path = 'project/screen.tsx';
    const init = await page.request.put(base + 'files/' + path, {
        headers: { 'x-vizzy-workspace': '1' },
        data: { version: (await tree()).version, text: code('Blue ocean') }
    });
    expect(init.ok(), await init.text()).toBeTruthy();
    const start = await tree();
    const url = '/quarry/projects/' + id + '/code?file=' + path;
    const second = await browser.newPage({
        baseURL: process.env.TEST_SECOND_GATEWAY,
        storageState: actorStorageState('user_editor')
    });
    const wall = 'test-wall-grid';
    const displays = await Promise.all(
        [0, 1].map(async (col) => {
            const screen = await browser.newPage({
                baseURL: col ? process.env.TEST_SECOND_GATEWAY : process.env.TEST_BASE_URL
            });
            await installDeviceIdentity(screen.context(), {
                kind: 'wall',
                col,
                row: 0,
                wallId: wall,
                device: manifest.devices['dev_wall_grid_' + col + '0']
            });
            await screen.goto('/wall?w=' + wall + '&c=' + col + '&r=0');
            return screen;
        })
    );
    const visual = await page.context().newPage();
    try {
        let socketWrites = 0;
        page.on('websocket', (socket) =>
            socket.on('framesent', ({ payload }) => {
                if (typeof payload !== 'string' && payload[0] === 0x27) socketWrites++;
            })
        );
        await Promise.all([
            page.goto(url),
            second.goto(url),
            visual.goto('/quarry/editor/' + id + '/' + commit + '/' + slide)
        ]);
        const editor = page.locator('.cm-content');
        const frame = 'iframe[title="application/Project"]';
        await expect(page.frameLocator(frame).getByText('Blue ocean')).toBeVisible({
            timeout: 20000
        });
        await expect(second.locator('.cm-content')).toContainText('Blue ocean');
        await expect(page.getByLabel('Presentation and slide for live editing')).toBeVisible();
        await expect(page.getByRole('link', { name: /Show in presentation/ })).toBeVisible();
        await page.getByLabel('Launch live preview', { exact: true }).click();
        await page.getByRole('button', { name: /Test Grid Wall/ }).click();
        await expect(second.getByText('Live · ' + wall)).toBeVisible({ timeout: 14000 });
        for (const screen of displays)
            await expect(screen.frameLocator(frame).getByText('Blue ocean')).toBeVisible({
                timeout: 15000
            });
        await editor.click();
        await page.keyboard.press('Control+End');
        await page.keyboard.insertText('\nconst broken =');
        await expect(page.getByText('Showing last working preview')).toBeVisible({
            timeout: 15000
        });
        expect(socketWrites).toBeGreaterThan(0);
        await expect(second.locator('.cm-content')).toContainText('broken');
        await expect(second.locator('.cm-ySelectionCaret').first()).toBeAttached();
        for (const screen of displays)
            await expect(screen.frameLocator(frame).getByText('Blue ocean')).toBeVisible();
        // Hold the second gateway's tile beyond the old fixed 1.4s switch.
        let activations = 0;
        for (const screen of displays)
            await screen.evaluate(() =>
                window.addEventListener(
                    'vizzy:activate',
                    () => (document.body.dataset.activated = 'yes')
                )
            );
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        await displays[1].route('**/workspace/program?*draft=*', async (route) => {
            await gate;
            await route.continue();
        });
        await page.keyboard.press('Control+a');
        await page.keyboard.insertText(code('Green ocean'));
        await expect(displays[0].locator(frame)).toHaveCount(2);
        await displays[0].waitForTimeout(1600);
        await expect(
            displays[0].frameLocator(frame + ':visible').getByText('Blue ocean')
        ).toBeVisible({ timeout: 450 });
        release();
        for (const screen of displays)
            await expect(
                screen.frameLocator(frame + ':visible').getByText('Green ocean')
            ).toBeVisible({ timeout: 18000 });
        await expect(second.frameLocator(frame).getByText('Green ocean')).toBeVisible();
        for (const screen of displays)
            if ((await screen.locator('body').getAttribute('data-activated')) === 'yes')
                activations++;
        expect(activations).toBe(2);
        // The application explicitly defers readiness on tile two, beyond the wall deadline.
        await page.keyboard.press('Control+a');
        await page.keyboard.insertText(
            "import {defineElement,h,waitUntilReady} from '@dsi-icl/vizzy-sdk'\nexport default defineElement(({col})=>{if(col===1)waitUntilReady(new Promise(done=>setTimeout(done,6500)));return <main>Late sunset</main>})"
        );
        await expect(displays[0].locator(frame)).toHaveCount(2);
        await expect(
            displays[0].frameLocator(frame + ':visible').getByText('Late sunset')
        ).toBeVisible({ timeout: 6000 });
        await expect(
            displays[1].frameLocator(frame + ':visible').getByText('Green ocean')
        ).toBeVisible({ timeout: 550 });
        await expect(
            displays[1].frameLocator(frame + ':visible').getByText('Late sunset')
        ).toBeVisible({ timeout: 6000 });
        expect((await tree()).commit).toBe(start.commit);
        await visual.close();
        await expect(page.getByText('Live · ' + wall)).toBeVisible();
        await page.getByRole('button', { name: 'Disconnect wall' }).click();
        await expect(second.getByText('Live · ' + wall)).toBeHidden({ timeout: 12000 });
    } finally {
        await Promise.all([...displays, second, visual].map((p) => p.close()));
    }
});
