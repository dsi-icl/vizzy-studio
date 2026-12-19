import { expect, test, type BrowserContext, type Locator, type Page } from 'playwright/test';

import {
    actorStorageState,
    forceRuntimeReconnect,
    layerRow,
    readHarnessManifest,
    selectLayer,
    waitForCanvasReady,
    waitForFonts
} from '../support/harness';

async function prepareEditor(page: Page, path: string) {
    await page.goto(path);
    await expect(page.getByText('Loading slide...')).toBeHidden();
    await expect(await layerRow(page, 'Editable harness layer')).toBeVisible();
    await waitForFonts(page);
    await waitForCanvasReady(page, '#slate canvas');
    await expect
        .poll(
            () =>
                page.evaluate(
                    () =>
                        (
                            window as Window & {
                                __EDITOR_ENGINE__?: { connectionStatus: string };
                            }
                        ).__EDITOR_ENGINE__?.connectionStatus ?? null
                ),
            { timeout: 15_000, intervals: [25, 50, 100, 200] }
        )
        .toBe('connected');

    return selectLayer(page, 'Editable harness layer');
}

async function setNumberField(locator: Locator, value: string) {
    await locator.click();
    await locator.press('ControlOrMeta+A');
    await locator.pressSequentially(value);
    await locator.press('Enter');
}

test('two editors converge bidirectionally on authoritative layer updates', async ({ browser }) => {
    test.setTimeout(90_000);
    const manifest = readHarnessManifest();
    const contexts: BrowserContext[] = [];
    const path = `/quarry/editor/${manifest.fixtures.convergenceProjectId}/${manifest.fixtures.convergenceCommitId}/${manifest.fixtures.convergenceSlideId}`;

    const createEditorPage = async (baseURL = manifest.baseUrl) => {
        const context = await browser.newContext({
            baseURL,
            storageState: actorStorageState('user_editor'),
            viewport: { width: 1440, height: 900 },
            deviceScaleFactor: 1,
            colorScheme: 'light',
            locale: 'en-GB',
            timezoneId: 'Europe/London',
            reducedMotion: 'reduce'
        });
        contexts.push(context);
        return context.newPage();
    };

    try {
        const [firstPage, secondPage] = await Promise.all([
            createEditorPage(),
            createEditorPage(process.env.TEST_SECOND_GATEWAY)
        ]);
        const [first, second] = await Promise.all([
            prepareEditor(firstPage, path),
            prepareEditor(secondPage, path)
        ]);

        // Normalize the dedicated mutable scope through the product controls so
        // retries are independent of an earlier run's in-memory autosave state.
        await setNumberField(first.x, '550');
        await expect(first.x).toHaveValue('550');
        await expect(second.x).toHaveValue('550', { timeout: 15_000 });
        await setNumberField(first.y, '270');
        await expect(first.y).toHaveValue('270');
        await expect(second.y).toHaveValue('270', { timeout: 15_000 });

        await forceRuntimeReconnect(firstPage, '__EDITOR_ENGINE__');
        await expect(first.x).toHaveValue('550');
        await expect(first.y).toHaveValue('270');

        await firstPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        // The default unsnapped editor moves ten pixels per keydown.
        await firstPage.keyboard.press('ArrowRight');
        await expect(first.x).toHaveValue('560');
        await expect(second.x).toHaveValue('560', { timeout: 15_000 });

        await secondPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await secondPage.keyboard.press('ArrowDown');
        await expect(second.y).toHaveValue('280');
        await expect(first.y).toHaveValue('280', { timeout: 15_000 });

        await firstPage.evaluate(() => {
            const harnessWindow = window as Window & {
                __EDITOR_ENGINE__?: {
                    sendJSON: (message: { type: string; origin?: string }) => void;
                };
                __HARNESS_KEYBOARD_UPSERT_COUNT__?: number;
            };
            const editorEngine = harnessWindow.__EDITOR_ENGINE__;
            if (!editorEngine) throw new Error('Editor engine was not available');
            const sendJSON = editorEngine.sendJSON;
            harnessWindow.__HARNESS_KEYBOARD_UPSERT_COUNT__ = 0;
            editorEngine.sendJSON = (message) => {
                if (message.type === 'upsert_layer' && message.origin === 'editor:keyboard_arrow') {
                    harnessWindow.__HARNESS_KEYBOARD_UPSERT_COUNT__ =
                        (harnessWindow.__HARNESS_KEYBOARD_UPSERT_COUNT__ ?? 0) + 1;
                }
                return sendJSON(message);
            };
        });
        await firstPage.evaluate(() => {
            for (let index = 0; index < 20; index += 1) {
                window.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'ArrowRight',
                        repeat: index > 0
                    })
                );
            }
            window.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight' }));
        });

        await expect
            .poll(() =>
                firstPage.evaluate(
                    () =>
                        (
                            window as Window & {
                                __HARNESS_KEYBOARD_UPSERT_COUNT__?: number;
                            }
                        ).__HARNESS_KEYBOARD_UPSERT_COUNT__ ?? 0
                )
            )
            .toBe(1);
        await expect(first.x).toHaveValue('760');
        await expect(second.x).toHaveValue('760', { timeout: 15_000 });

        // A's undo reverses the held key in one step. B's vertical move survives.
        await firstPage.keyboard.press('ControlOrMeta+z');
        await expect(first.x).toHaveValue('560');
        await expect(second.x).toHaveValue('560');
        await expect(second.y).toHaveValue('280');
        await firstPage.getByRole('button', { name: 'Redo', exact: true }).click();
        await expect(first.x).toHaveValue('760');
        await expect(second.x).toHaveValue('760');
        await secondPage.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(first.y).toHaveValue('270');
        await expect(first.x).toHaveValue('760');
        await secondPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await secondPage.keyboard.press('ArrowRight');
        await expect(first.x).toHaveValue('770');
        const saved = await firstPage.evaluate(
            () =>
                new Promise<boolean>((resolve) => {
                    const engine = (
                        window as unknown as {
                            __EDITOR_ENGINE__: {
                                subscribeToSaveResponse: (
                                    cb: (data: { success: boolean }) => void
                                ) => () => void;
                                requestSave: (message: string) => void;
                            };
                        }
                    ).__EDITOR_ENGINE__;
                    const off = engine.subscribeToSaveResponse((data) => {
                        off();
                        resolve(data.success);
                    });
                    engine.requestSave('Cross-gateway snapshot');
                })
        );
        expect(saved).toBe(true);
        await firstPage.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(firstPage.getByText(/Skipped this change/)).toBeVisible();
        await expect(first.x).toHaveValue('770');
        await expect(second.x).toHaveValue('770');

        await setNumberField(first.x, '550');
        await expect(second.x).toHaveValue('550', { timeout: 15_000 });
        await setNumberField(first.y, '270');
        await expect(second.y).toHaveValue('270', { timeout: 15_000 });
        await forceRuntimeReconnect(firstPage, '__EDITOR_ENGINE__');
        await firstPage.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(second.x).toHaveValue('770');
        await firstPage.getByRole('button', { name: 'Redo', exact: true }).click();
        // Each gateway delivers the redo independently. The offline edit below
        // uses the first editor's projection, so wait for its acknowledgement too.
        await expect(first.x).toHaveValue('550');
        await expect(second.x).toHaveValue('550');
        // Close the socket and submit synchronously, before the reconnect timer can fire.
        const delivered = await firstPage.evaluate(() => {
            const e = (
                window as unknown as {
                    __EDITOR_ENGINE__: {
                        ws: WebSocket;
                        projected: Map<number, { config: { cx: number } }>;
                        sendJSON: (m: unknown) => boolean;
                    };
                }
            ).__EDITOR_ENGINE__;
            const layer = structuredClone(e.projected.get(3)!);
            layer.config.cx += 10;
            e.ws.close(4100, 'Offline edit');
            return e.sendJSON({ type: 'upsert_layer', origin: 'editor:keyboard_arrow', layer });
        });
        expect(delivered).toBe(false);
        await expect(second.x).toHaveValue('560', { timeout: 15000 });
        await setNumberField(second.x, '550');
        await expect(first.x).toHaveValue('550');

        await secondPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await setNumberField(first.x, '600');
        await expect(second.x).toHaveValue('600');
        const slidesPanel = secondPage.getByRole('button', { name: 'Slides panel' });
        if ((await slidesPanel.getAttribute('aria-pressed')) === 'false') await slidesPanel.click();
        await firstPage.getByRole('button', { name: 'Add slide', exact: true }).click();
        await expect(
            secondPage.getByRole('button', { name: /^Slide \d+: New Slide$/ })
        ).toBeVisible();
        // A load balancer preserves origin. The local harness uses different ports, so carry
        // the same tab identifier across origins for this reload only.
        const tab = await firstPage.evaluate(() =>
            sessionStorage.getItem('vizzy:browser:vizzy.editor.history')
        );
        expect(tab).toBeTruthy();
        await firstPage.addInitScript(
            (id) => sessionStorage.setItem('vizzy:browser:vizzy.editor.history', id!),
            tab
        );
        const reassigned = await prepareEditor(
            firstPage,
            new URL(path, process.env.TEST_SECOND_GATEWAY ?? manifest.baseUrl).href
        );
        await expect(reassigned.x).toHaveValue('600');
        await firstPage.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect(reassigned.x).toHaveValue('550');
        await firstPage.getByRole('button', { name: 'Undo slide change' }).click();
        await expect(
            secondPage.getByRole('button', { name: /^Slide \d+: New Slide$/ })
        ).toHaveCount(0);
        await firstPage.getByRole('button', { name: 'Redo slide change' }).click();
        await expect(
            secondPage.getByRole('button', { name: /^Slide \d+: New Slide$/ })
        ).toBeVisible();
        await firstPage.getByRole('button', { name: 'Undo slide change' }).click();
        await expect(
            secondPage.getByRole('button', { name: /^Slide \d+: New Slide$/ })
        ).toHaveCount(0);
    } finally {
        await Promise.all(contexts.map((context) => context.close()));
    }
});

test('competing editors cannot claim the same address or reuse a deleted address', async ({
    browser
}) => {
    test.setTimeout(60_000);
    const { baseUrl, fixtures } = readHarnessManifest();
    const path =
        '/quarry/editor/' +
        fixtures.convergenceProjectId +
        '/' +
        fixtures.convergenceCommitId +
        '/' +
        fixtures.convergenceSlideId;
    const contexts = await Promise.all(
        [baseUrl, process.env.TEST_SECOND_GATEWAY ?? baseUrl].map((baseURL) =>
            browser.newContext({
                baseURL,
                storageState: actorStorageState('user_editor'),
                viewport: { width: 1440, height: 900 }
            })
        )
    );
    try {
        const pages = await Promise.all(contexts.map((c) => c.newPage()));
        await Promise.all(pages.map((p) => prepareEditor(p, path)));
        const address = 30000 + Math.floor(Math.random() * 30000);
        const create = (page: Page) =>
            page.evaluate(
                (numericId) =>
                    new Promise<boolean>((resolve, reject) => {
                        const engine = (
                            window as unknown as {
                                __EDITOR_ENGINE__: {
                                    ws: WebSocket;
                                    sendJSON: (m: unknown) => void;
                                    projected: Map<number, object>;
                                };
                            }
                        ).__EDITOR_ENGINE__;
                        const createRequestId = crypto.randomUUID();
                        const timer = setTimeout(
                            () => reject(Error('No create acknowledgement')),
                            15000
                        );
                        function receive(e: MessageEvent) {
                            if (typeof e.data !== 'string') return;
                            const m = JSON.parse(e.data);
                            if (
                                m.type === 'layer_create_response' &&
                                m.createRequestId === createRequestId
                            ) {
                                clearTimeout(timer);
                                engine.ws.removeEventListener('message', receive);
                                resolve(m.success);
                            }
                        }
                        engine.ws.addEventListener('message', receive);
                        engine.sendJSON({
                            type: 'upsert_layer',
                            origin: 'editor:paste_layers',
                            createRequestId,
                            layer: { ...structuredClone(engine.projected.get(3)), numericId }
                        });
                    }),
                address
            );
        const results = await Promise.all(pages.map(create));
        expect(results.filter(Boolean)).toHaveLength(1);
        const winner = pages[results.indexOf(true)];
        const present = (p: Page) =>
            p.evaluate(
                (id) =>
                    (
                        window as unknown as {
                            __EDITOR_ENGINE__: { projected: Map<number, object> };
                        }
                    ).__EDITOR_ENGINE__.projected.has(id),
                address
            );
        const peer = pages[results.indexOf(false)];
        await expect.poll(() => present(peer)).toBe(true);
        await winner.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect.poll(() => present(peer)).toBe(false);
        expect(await create(peer)).toBe(false);
    } finally {
        await Promise.all(contexts.map((c) => c.close()));
    }
});

test('slide copy and deletion can be replayed from another connection', async ({ browser }) => {
    test.setTimeout(60000);
    const { baseUrl, fixtures } = readHarnessManifest();
    const context = await browser.newContext({
        baseURL: baseUrl,
        storageState: actorStorageState('user_editor'),
        viewport: { width: 1440, height: 900 }
    });
    try {
        const page = await context.newPage();
        const path =
            '/quarry/editor/' +
            fixtures.convergenceProjectId +
            '/' +
            fixtures.convergenceCommitId +
            '/' +
            fixtures.convergenceSlideId;
        await prepareEditor(page, path);
        const expand = async () => {
            const button = page.getByRole('button', { name: 'Slides panel' });
            if ((await button.getAttribute('aria-pressed')) === 'false') await button.click();
        };
        await expand();
        const source = page.getByText('Convergence workflow', { exact: true });
        // Other slides show their titles as a tooltip; the rail row carries it in its name.
        const duplicate = page.getByRole('button', {
            name: /^Slide \d+: Convergence workflow \(Copy\)$/
        });
        const undo = page.getByRole('button', { name: 'Undo slide change' });
        const redo = page.getByRole('button', { name: 'Redo slide change' });
        // Each row's actions menu has Duplicate and, when the slide can be removed, Delete.
        // Hold just the HTTP acknowledgement so the bus can deliver the
        // committed copy first. Verify the same row survives both paths.
        let acknowledge!: () => void;
        const acknowledged = new Promise<void>((resolve) => {
            acknowledge = resolve;
        });
        await page.route('**/*', async (route) => {
            if (
                route.request().method() !== 'POST' ||
                !route.request().postData()?.includes('newSlideId')
            )
                return route.continue();
            const response = await route.fetch();
            // A server function can return a serialized error with HTTP 200.
            expect(response.ok()).toBe(true);
            expect(await response.text()).not.toContain('$TSR/Error');
            await duplicate.waitFor({ state: 'visible', timeout: 8000 });
            await route.fulfill({ response });
            acknowledge();
        });
        await expect(source).toBeVisible();
        await page
            .getByRole('button', { name: 'Actions for Convergence workflow', exact: true })
            .click();
        await page.getByRole('menuitem', { name: 'Duplicate' }).click();
        await acknowledged;
        await expect(duplicate).toHaveCount(1);
        await page
            .getByRole('button', { name: 'Actions for Convergence workflow (Copy)', exact: true })
            .click();
        await page.getByRole('menuitem', { name: 'Delete' }).click();
        await expect(duplicate).toHaveCount(0);
        await prepareEditor(page, path);
        await expand();
        await undo.click();
        await expect(duplicate).toBeVisible();
        await undo.click();
        await expect(duplicate).toHaveCount(0);
        await redo.click();
        await expect(duplicate).toBeVisible();
        await redo.click();
        await expect(duplicate).toHaveCount(0);
    } finally {
        await context.close();
    }
});

test('one keyboard gesture moves two selected layers and one undo restores both', async ({
    browser
}) => {
    const { baseUrl, fixtures } = readHarnessManifest();
    const context = await browser.newContext({
        baseURL: baseUrl,
        storageState: actorStorageState('user_editor'),
        viewport: { width: 1440, height: 900 }
    });
    try {
        const page = await context.newPage();
        await prepareEditor(
            page,
            '/quarry/editor/' +
                fixtures.convergenceProjectId +
                '/' +
                fixtures.convergenceCommitId +
                '/' +
                fixtures.convergenceSlideId
        );
        await page.evaluate(() =>
            (
                window as unknown as {
                    __EDITOR_STORE__: { setState: (state: { selectedLayerIds: string[] }) => void };
                }
            ).__EDITOR_STORE__.setState({ selectedLayerIds: ['2', '3'] })
        );
        const positions = () =>
            page.evaluate(() => {
                const layers = (
                    window as unknown as {
                        __EDITOR_ENGINE__: { projected: Map<number, { config: { cx: number } }> };
                    }
                ).__EDITOR_ENGINE__.projected;
                return [2, 3].map((id) => layers.get(id)!.config.cx);
            });
        const before = await positions();
        // Arrow keys move the selection whenever focus is outside a text field.
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.keyboard.press('ArrowRight');
        await expect.poll(positions).toEqual(before.map((n) => n + 10));
        await page.getByRole('button', { name: 'Undo', exact: true }).click();
        await expect.poll(positions).toEqual(before);
    } finally {
        await context.close();
    }
});
