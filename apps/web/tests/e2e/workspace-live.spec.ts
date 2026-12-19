import { test, expect } from 'playwright/test';

import {
    actorStorageState,
    readHarnessManifest,
    installDeviceIdentity,
    sourceEditor
} from '../support/harness';
test.use({ storageState: actorStorageState('user_admin') });
test('live code survives a bad edit and follows two gateways without publishing', async ({
    page,
    browser
}) => {
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' || !process.env.TEST_SECOND_GATEWAY,
        'Disposable two gateway test'
    );
    test.setTimeout(150000);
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
        "import { defineElement,h,subscribe,dispatch } from '@dsi-icl/vizzy-sdk'\nexport default defineElement(()=>{const counter=<output/>; subscribe('*',s=>{if(s)counter.textContent='Votes '+s.votes});return <main><span>" +
        text +
        '</span>{counter}' +
        (text === 'Live controls' ? "<button onClick={()=>dispatch('vote')}>Vote</button>" : '') +
        '</main>})';
    const path = 'project/screen.tsx';
    const markerFile = await page.request.put(base + 'files/elements/Marker.tsx', {
        headers: { 'x-vizzy-workspace': '1' },
        data: {
            version: (await tree()).version,
            text: "import {h,defineElement,onVisibilityChange,onPresentationFrame} from '@dsi-icl/vizzy-sdk'\nexport default defineElement(()=>{const n=<output/>;onVisibilityChange(s=>n.textContent=s.phase);onPresentationFrame(t=>n.dataset.frame=String(t));return n})"
        }
    });
    expect(markerFile.ok(), await markerFile.text()).toBeTruthy();
    const init = await page.request.put(base + 'files/' + path, {
        headers: { 'x-vizzy-workspace': '1' },
        data: { version: (await tree()).version, text: code('Blue ocean') }
    });
    expect(init.ok(), await init.text()).toBeTruthy();
    const controller = await page.request.put(base + 'files/project/controller.tsx', {
        headers: { 'x-vizzy-workspace': '1' },
        data: { version: (await tree()).version, text: code('Live controls') }
    });
    expect(controller.ok(), await controller.text()).toBeTruthy();
    const backend = await page.request.put(base + 'files/server/index.ts', {
        headers: { 'x-vizzy-workspace': '1' },
        data: {
            version: (await tree()).version,
            text: 'export default (s,e)=>{const votes=(s.votes??0)+e.commands.length;return {votes,public:{votes}}}'
        }
    });
    expect(backend.ok(), await backend.text()).toBeTruthy();
    const start = await tree();
    const url = '/quarry/projects/' + id + '/source?file=' + path;
    const second = await browser.newPage({
        baseURL: process.env.TEST_SECOND_GATEWAY,
        storageState: actorStorageState('user_editor')
    });
    const wall = 'test-wall-grid';
    const motion: Buffer[][] = [[], []];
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
            screen.on('websocket', (socket) =>
                socket.on('framereceived', ({ payload }) => {
                    if (typeof payload !== 'string' && payload[0] === 0x28)
                        motion[col].push(payload);
                })
            );
            await screen.goto('/wall?w=' + wall + '&c=' + col + '&r=0');
            return screen;
        })
    );
    const visual = await page.context().newPage();
    const gallery = await page.context().newPage();
    try {
        let socketWrites = 0;
        page.on('websocket', (socket) =>
            socket.on('framesent', ({ payload }) => {
                if (typeof payload !== 'string' && payload[0] === 0x27) socketWrites++;
            })
        );
        await Promise.all([
            gallery.goto('/gallery?w=' + wall),
            page.goto(url),
            second.goto(url),
            visual.goto('/quarry/editor/' + id + '/' + commit + '/' + slide)
        ]);
        const editor = sourceEditor(page);
        const frame = 'iframe[title="application/Project"]';
        await expect(page.frameLocator(frame).getByText('Blue ocean')).toBeVisible({
            timeout: 20000
        });
        await expect(sourceEditor(second)).toContainText('Blue ocean');
        await expect(page.getByLabel('Presentation and slide for live editing')).toBeVisible();
        await expect(page.getByRole('link', { name: /Show in presentation/ })).toBeVisible();
        // The editing-mode switch's Source item links to the Source page.
        await expect(
            visual.getByLabel('Editing mode').getByText('Source', { exact: true })
        ).toHaveAttribute('href', '/quarry/projects/' + id + '/source');
        await page.getByRole('button', { name: 'Show on wall', exact: true }).click();
        await page.getByRole('button', { name: /Test Grid Wall/ }).click();
        await expect(second.getByText('Live · ' + wall)).toBeVisible({ timeout: 14000 });
        for (const screen of displays)
            await expect(
                screen.frameLocator(frame + ':visible').getByText('Blue ocean')
            ).toBeVisible({
                timeout: 15000
            });
        await expect(
            gallery
                .frameLocator('iframe[title="controller/Project"]:visible')
                .getByText('Live controls')
        ).toBeVisible({ timeout: 15000 });
        // No explicit preview session. Prove a real controller command reaches both
        // gateways and the application beneath the visual editor's native layers.
        const controls = gallery.frameLocator('iframe[title="controller/Project"]:visible');
        await expect(controls.getByText('Votes 0')).toBeVisible({ timeout: 15000 });
        await controls.getByRole('button', { name: 'Vote', exact: true }).click();
        for (const view of [...displays, visual]) {
            await expect(
                view
                    .frameLocator(frame + ':visible')
                    .first()
                    .getByText('Votes 1')
            ).toBeVisible({ timeout: 15000 });
        }
        await gallery.close();
        // Inject one ordinary editor layer through the wall's layout callback. Then use its
        // real binary drag path, including interpolation, on both enrolled tiles.
        const tile = displays[0];
        const admin = await page.context().newPage();
        await expect(tile.getByText(/shadow moves/)).toHaveCount(0);
        await admin.goto('/admin/walls/' + wall);
        // The button is enabled once hydrated; the saved probe turns it into Stop.
        await admin.getByRole('button', { name: 'Show timing for 5 minutes' }).click();
        await expect(admin.getByRole('button', { name: 'Stop timing overlay' })).toBeVisible();
        for (const screen of displays)
            await expect(screen.getByText(/shadow moves/)).toBeVisible({ timeout: 12000 });
        const width = await tile.evaluate(
            () =>
                (window as unknown as { __WALL_ENGINE__: { viewport: { w: number } } })
                    .__WALL_ENGINE__.viewport.w
        );
        async function move(cx: number, init = false) {
            await Promise.all(
                displays.map((screen) =>
                    screen.evaluate(
                        ({ cx, init }) => {
                            const e = (
                                window as unknown as {
                                    __WALL_ENGINE__: { viewport: { w: number } };
                                }
                            ).__WALL_ENGINE__ as unknown as {
                                layoutCallbacks: Set<(data: unknown) => void>;
                                handleMessage: (ev: MessageEvent) => void;
                            };
                            const numericId = 58471;
                            if (init) {
                                for (const notify of e.layoutCallbacks)
                                    notify({
                                        type: 'upsert_layer',
                                        layer: {
                                            type: 'web',
                                            numericId,
                                            url: 'vizzy:element/Marker',
                                            config: {
                                                cx,
                                                cy: 200,
                                                width: 200,
                                                height: 300,
                                                rotation: 45,
                                                scaleX: -1,
                                                scaleY: 1,
                                                zIndex: 3,
                                                visible: true
                                            }
                                        }
                                    });
                            } else {
                                const buf = new ArrayBuffer(33);
                                const view = new DataView(buf);
                                view.setUint8(0, 5);
                                view.setUint16(1, 1, true);
                                view.setUint16(3, numericId, true);
                                [cx, 200, 200, 300, -1, 1, 45].forEach((n, i) =>
                                    view.setFloat32(5 + 4 * i, n, true)
                                );
                                e.handleMessage(new MessageEvent('message', { data: buf }));
                            }
                        },
                        { cx, init }
                    )
                )
            );
        }
        await move(width / 4, true);
        const marker = 'iframe[title="element/Marker"]';
        const output = tile.frameLocator(marker).locator('output');
        await expect(output).toHaveText('active');
        await expect(tile.frameLocator(marker).locator('body')).toHaveCSS(
            'background-color',
            'rgba(0, 0, 0, 0)'
        );
        await expect(displays[1].locator(marker)).toHaveCount(0);
        await move(width * 0.23);
        await tile.waitForTimeout(460);
        await move(width * 0.2);
        await expect(displays[1].getByText(/shadow moves 33\/66 B/)).toBeVisible();
        await move(width * 0.8);
        await expect(displays[1].frameLocator(marker).locator('output')).toHaveText('preloading');
        await move(width);
        await expect(displays[1].frameLocator(marker).locator('output')).toHaveText('active');
        await expect(output).toHaveText('active');
        await move(width * 1.8);
        await expect(output).toHaveText('suspended');
        const frozen = await output.getAttribute('data-frame');
        await tile.waitForTimeout(130);
        expect(await output.getAttribute('data-frame')).toBe(frozen);
        await move(width);
        await expect(output).toHaveText('active');
        await expect.poll(() => output.getAttribute('data-frame')).not.toBe(frozen);
        await move(width * 1.8);
        await expect(tile.locator(marker)).toHaveCount(0);
        await move(width);
        await expect(output).toHaveText('active');
        for (const screen of displays)
            await screen.evaluate(() => {
                const e = (window as unknown as { __WALL_ENGINE__: { viewport: { w: number } } })
                    .__WALL_ENGINE__ as unknown as {
                    layoutCallbacks: Set<(data: unknown) => void>;
                };
                for (const notify of e.layoutCallbacks)
                    notify({ type: 'delete_layer', numericId: 58471 });
            });
        await admin.getByRole('button', { name: 'Stop timing overlay' }).click();
        await expect(tile.getByText(/shadow moves/)).toHaveCount(0, { timeout: 10000 });
        await admin.close();
        // Use the real authenticated editor and the seeded rectangle spanning the seam.
        // The second gateway must preserve both the originating timestamp and start pose.
        await visual.evaluate(() => {
            const engine = (window as unknown as { __EDITOR_ENGINE__: { ws: WebSocket } })
                .__EDITOR_ENGINE__;
            const packet = new DataView(new ArrayBuffer(33));
            packet.setUint8(0, 5);
            packet.setUint16(1, 1, true);
            packet.setUint16(3, 2, true);
            [1930, 270, 560, 360, 1, 1, 0].forEach((v, i) => packet.setFloat32(5 + i * 4, v, true));
            engine.ws.send(packet.buffer);
        });
        await expect.poll(() => motion.map((frames) => frames.length)).toEqual([1, 1]);
        expect(motion[1][0]).toEqual(motion[0][0]);
        expect(motion[0][0].length).toBe(69);
        expect(motion[0][0].readFloatLE(41)).toBe(1920);
        expect(motion[0][0].readFloatLE(5)).toBe(1930);
        // Run is in the project menu, so Task settings stays in this tab (decision 83).
        const settings = page.getByRole('link', { name: 'Task settings', exact: true });
        await expect(settings).toHaveAttribute('href', /\/quarry\/projects\/\w+\/run.*#settings$/);
        await expect(settings).not.toHaveAttribute('target', /./);
        const keyword = page.locator('.cm-line span').first();
        const color = () => keyword.evaluate((node) => getComputedStyle(node).color);
        let light = '';
        for (const theme of ['Light', 'Dark', 'Light']) {
            await page.getByRole('button', { name: 'Theme', exact: true }).click();
            await page.getByRole('menuitemradio', { name: theme, exact: true }).click();
            await page.keyboard.press('Escape');
            await expect(
                page.getByRole('menuitemradio', { name: theme, exact: true })
            ).toBeHidden();
            await expect(page.locator('html')).toHaveClass(new RegExp(theme.toLowerCase()));
            if (theme === 'Dark') await expect.poll(color).not.toBe(light);
            else if (light) await expect.poll(color).toBe(light);
            else light = await color();
        }
        const top = () => editor.evaluate((node) => node.getBoundingClientRect().top);
        const before = await top();
        await editor.click();
        await page.keyboard.press('Control+End');
        await page.keyboard.insertText('\nconst broken = ; defineElement(ctx=>{ctx.layout?.');
        // The preview status keeps the last good build and toggles the build error.
        const lastGood = page.getByRole('button', {
            name: 'Showing the last good build',
            exact: true
        });
        await expect(lastGood).toBeVisible({
            timeout: 15000
        });
        expect(await top()).toBe(before);
        await page.getByRole('button', { name: 'Dismiss the build error', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Retry preview' })).toBeHidden();
        await lastGood.click();
        await expect(page.getByRole('button', { name: 'Retry preview' })).toBeVisible();
        await editor.focus();
        await page.keyboard.press('Control+End');
        await page.keyboard.press('Control+Space');
        await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('screenHeight', {
            timeout: 12000
        });
        await page.keyboard.press('Escape');
        expect(socketWrites).toBeGreaterThan(0);
        await expect(sourceEditor(second)).toContainText('broken');
        await expect(second.locator('.cm-ySelectionCaret').first()).toBeAttached();
        for (const screen of displays)
            await expect(
                screen.frameLocator(frame + ':visible').getByText('Blue ocean')
            ).toBeVisible();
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
        const started = Date.now();
        await page.keyboard.insertText(code('Green ocean'));
        await Promise.all([
            (async () => {
                await expect(displays[0].locator(frame)).toHaveCount(2);
                await displays[0].waitForTimeout(1600);
            })(),
            ...[page, second].map(async (tab, i) => {
                await expect(tab.frameLocator(frame).getByText('Green ocean')).toBeVisible({
                    timeout: 12000
                });
                console.log('Code preview gateway', i + 1, Date.now() - started, 'ms');
            })
        ]);
        await expect(
            displays[0].frameLocator(frame + ':visible').getByText('Blue ocean')
        ).toBeVisible({ timeout: 450 });
        release();
        for (const screen of displays)
            await expect(
                screen.frameLocator(frame + ':visible').getByText('Green ocean')
            ).toBeVisible({ timeout: 18000 });
        await expect(
            visual
                .frameLocator(frame + ':visible')
                .first()
                .getByText('Green ocean')
        ).toBeVisible({ timeout: 10000 });
        await expect(second.frameLocator(frame).getByText('Green ocean')).toBeVisible();
        for (const screen of displays)
            if ((await screen.locator('body').getAttribute('data-activated')) === 'yes')
                activations++;
        expect(activations).toBe(2);
        await sourceEditor(second).click();
        // The application returns asynchronously on tile two, beyond the wall deadline.
        await second.keyboard.press('Control+a');
        await second.keyboard.insertText(
            "import {defineElement,h} from '@dsi-icl/vizzy-sdk'\nexport default defineElement(async ({col})=>{if(col===1)await new Promise(done=>setTimeout(done,6500));return <main>Late sunset</main>})"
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
        for (const tab of [page, second])
            await expect(tab.frameLocator(frame).getByText('Late sunset')).toBeVisible();
        expect((await tree()).commit).toBe(start.commit);
        await visual.close();
        await expect(page.getByText('Live · ' + wall)).toBeVisible();
        await page.getByRole('button', { name: 'Stop live' }).click();
        // Stop live only clears the binding; nothing earlier comes back (AUT-47).
        const stop = page.getByRole('alertdialog', { name: /^Stop live on / });
        await expect(stop).toContainText('The wall is cleared.');
        await stop.getByRole('button', { name: 'Stop live', exact: true }).click();
        await expect(stop).toBeHidden();
        await expect(second.getByText('Live · ' + wall)).toBeHidden({ timeout: 12000 });
    } finally {
        await Promise.all([...displays, second, visual, gallery].map((p) => p.close()));
    }
});
