import { MongoClient } from 'mongodb';
import { expect, test, type Page } from 'playwright/test';

import { actorStorageState, readHarnessManifest, waitForCanvasReady } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

async function openInteractionEditor(page: Page, search = '') {
    const { fixtures } = readHarnessManifest();
    await page.goto(
        `/quarry/editor/${fixtures.interactionProjectId}/${fixtures.interactionCommitId}/${fixtures.interactionSlideId}${search}`
    );
    await expect(page.getByText('Loading slide...')).toBeHidden();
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
}

const LINE_LAYER = {
    numericId: 4,
    type: 'line',
    line: [200, 400, 600, 600],
    config: {
        cx: 400,
        cy: 500,
        width: 400,
        height: 200,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 3,
        visible: true
    },
    strokeColor: '#f8fafc',
    strokeDash: [],
    strokeWidth: 12
} as const;

/** Page coordinates of a stage point, or of a Transformer anchor when `anchor` is given. */
async function stagePoint(page: Page, x: number, y: number, anchor?: string) {
    return page.evaluate(
        ({ x, y, anchor }) => {
            type Node = {
                getAbsolutePosition: () => { x: number; y: number };
                isVisible: () => boolean;
            };
            type Stage = {
                container: () => HTMLElement;
                scaleX: () => number;
                find: (selector: string) => Node[];
            };
            const stages = (window as unknown as { Konva: { stages: Stage[] } }).Konva.stages;
            const stage = stages.find((s) => s.container().closest('#slate'))!;
            const box = stage.container().getBoundingClientRect();
            if (anchor) {
                // The stage keeps an idle Transformer too; use the one that is showing.
                const point = stage
                    .find('.' + anchor)
                    .find((node) => node.isVisible())!
                    .getAbsolutePosition();
                return { x: box.left + point.x, y: box.top + point.y };
            }
            return { x: box.left + x * stage.scaleX(), y: box.top + y * stage.scaleX() };
        },
        { x, y, anchor }
    );
}

/** The editor stage's zoom: screen pixels per wall pixel. */
function stageScale(page: Page) {
    return page.evaluate(() => {
        type Stage = { container: () => HTMLElement; scaleX: () => number };
        const stages = (window as unknown as { Konva: { stages: Stage[] } }).Konva.stages;
        return stages.find((s) => s.container().closest('#slate'))!.scaleX();
    });
}

test('a drawn line moves and resizes like other layers', async ({ page }) => {
    await openInteractionEditor(page);
    await page.evaluate((layer) => {
        const harnessWindow = window as unknown as {
            __EDITOR_STORE__: {
                getState: () => { upsertLayer: (layer: unknown) => void };
                setState: (state: { selectedLayerIds: string[] }) => void;
            };
            __EDITOR_ENGINE__: { createLayer: (origin: string, layer: unknown) => void };
        };
        harnessWindow.__EDITOR_STORE__.getState().upsertLayer(layer);
        harnessWindow.__EDITOR_ENGINE__.createLayer('test:line_layer', layer);
        harnessWindow.__EDITOR_STORE__.setState({ selectedLayerIds: [String(layer.numericId)] });
    }, LINE_LAYER);
    const line = () =>
        page.evaluate(() => {
            const projected = (
                window as unknown as {
                    __EDITOR_ENGINE__: {
                        projected: Map<number, { line: number[]; config: { width: number } }>;
                    };
                }
            ).__EDITOR_ENGINE__.projected.get(4)!;
            return { points: projected.line, width: projected.config.width };
        });
    await expect.poll(async () => (await line()).points).toEqual(LINE_LAYER.line);

    // Drag the stroke by its middle. The pointer lands on whole screen pixels, so the line
    // must follow the pointer's actual move, converted to wall pixels.
    const pixel = (p: { x: number; y: number }) => ({ x: Math.round(p.x), y: Math.round(p.y) });
    const start = pixel(await stagePoint(page, 400, 500));
    const end = pixel(await stagePoint(page, 500, 550));
    const scale = await stageScale(page);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(Math.round((start.x + end.x) / 2), Math.round((start.y + end.y) / 2), {
        steps: 4
    });
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.up();
    const [dx, dy] = [(end.x - start.x) / scale, (end.y - start.y) / scale];
    await expect
        .poll(async () => (await line()).points.map((v, i) => v - LINE_LAYER.line[i]))
        .toEqual([dx, dy, dx, dy].map((v) => expect.closeTo(v, 0)));

    // Resize it with the Transformer's right handle.
    const handle = await stagePoint(page, 0, 0, 'middle-right');
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(handle.x + 40, handle.y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await line()).width).toBeGreaterThan(LINE_LAYER.config.width);
});

/** Writes an element file into the interaction project's workspace. */
async function writeElement(page: Page, name: string, marker: string) {
    const { fixtures } = readHarnessManifest();
    const base = '/api/projects/' + fixtures.interactionProjectId + '/workspace/';
    const tree = await (await page.request.get(base + 'tree')).json();
    const response = await page.request.put(base + 'files/elements/' + name + '.tsx', {
        headers: { 'x-vizzy-workspace': '1' },
        data: {
            version: tree.version,
            text:
                "import { defineElement, h } from '@dsi-icl/vizzy-sdk';\n// " +
                marker +
                '\nexport default defineElement(() => <main>' +
                marker +
                '</main>);\n'
        }
    });
    expect(response.ok(), await response.text()).toBeTruthy();
}

async function placeElement(page: Page, numericId: number, name: string) {
    await page.evaluate(
        ({ numericId, name }) => {
            const harness = window as unknown as {
                __EDITOR_STORE__: {
                    getState: () => {
                        upsertLayer: (layer: unknown) => void;
                        setInspectorTab: (tab: string) => void;
                    };
                    setState: (state: { selectedLayerIds: string[] }) => void;
                };
                __EDITOR_ENGINE__: { createLayer: (origin: string, layer: unknown) => void };
            };
            const layer = {
                numericId,
                type: 'web',
                url: 'vizzy:element/' + name,
                programValues: {},
                scale: 1,
                config: {
                    cx: 1200 + numericId * 10,
                    cy: 600,
                    width: 800,
                    height: 600,
                    rotation: 0,
                    scaleX: 1,
                    scaleY: 1,
                    zIndex: numericId,
                    visible: true
                }
            };
            harness.__EDITOR_STORE__.getState().upsertLayer(layer);
            harness.__EDITOR_ENGINE__.createLayer('test:live_element', layer);
            harness.__EDITOR_STORE__.setState({ selectedLayerIds: [String(numericId)] });
            harness.__EDITOR_STORE__.getState().setInspectorTab('element');
        },
        { numericId, name }
    );
}

async function expectSourceOpen(page: Page, name: string, marker: string) {
    await expect(page.getByText('elements/' + name + '.tsx', { exact: true })).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText(marker);
    await expect(page.locator('.cm-content').getByText(marker).first()).toBeInViewport();
}

test('Edit source opens the element file from a fresh load and with the code panel open', async ({
    page
}) => {
    await openInteractionEditor(page, '?mode=slides');
    await writeElement(page, 'ProbeOne', 'probe-one-marker');
    await writeElement(page, 'ProbeTwo', 'probe-two-marker');

    // From Slides: Split opens with the element's file.
    await placeElement(page, 61, 'ProbeOne');
    await page.getByRole('button', { name: 'Edit source' }).click();
    await expect(page).toHaveURL(/mode=split/);
    await expectSourceOpen(page, 'ProbeOne', 'probe-one-marker');

    // With Split already open on another file, Edit source switches to this one.
    await placeElement(page, 62, 'ProbeTwo');
    await page.getByRole('button', { name: 'Edit source' }).click();
    await expectSourceOpen(page, 'ProbeTwo', 'probe-two-marker');

    // Back to the first one, and the address names it on a fresh load too.
    await placeElement(page, 61, 'ProbeOne');
    await expectSourceOpen(page, 'ProbeOne', 'probe-one-marker');
    await openInteractionEditor(page, '?mode=split&entry=element%2FProbeTwo');
    await expectSourceOpen(page, 'ProbeTwo', 'probe-two-marker');
    await expect(page).not.toHaveURL(/entry=/);
});

test('open files keep their tabs, cursor and edits across Source, Split, Slides and a reload', async ({
    page
}) => {
    const { fixtures } = readHarnessManifest();
    await openInteractionEditor(page, '?mode=slides');
    await writeElement(page, 'TabOne', 'tab-one-marker');
    await writeElement(page, 'TabTwo', 'tab-two-marker');
    await page.goto('/quarry/projects/' + fixtures.interactionProjectId + '/source');
    const tabs = page.getByRole('tablist', { name: 'Open files' });
    const cursor = () =>
        page.evaluate(() => {
            const content = document.querySelector('.cm-content') as unknown as {
                cmTile?: { view: { state: { selection: { main: { head: number } } } } };
                cmView?: { view: { state: { selection: { main: { head: number } } } } };
            } | null;
            // Null while a mode switch or reload is still mounting the editor; the poll retries.
            const view = content && (content.cmTile ?? content.cmView);
            return view ? view.view.state.selection.main.head : null;
        });

    await page.getByText('TabOne.tsx', { exact: true }).click();
    await expect(page.locator('.cm-content')).toContainText('tab-one-marker');
    await page.getByText('TabTwo.tsx', { exact: true }).click();
    await expect(page.locator('.cm-content')).toContainText('tab-two-marker');
    await page.locator('.cm-line').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' // unsaved-edit');
    const head = await cursor();
    expect(head).toBeGreaterThan(0);
    await expect(tabs.getByRole('img', { name: 'Unsaved edits' })).toHaveCount(1);
    // Leaving asks first while an edit has not reached Studio; switch once it has.
    await expect(page.getByText('Shared draft saved · not a version yet')).toBeVisible();

    const check = async () => {
        await expect(tabs.getByRole('tab')).toHaveText([
            'elements/TabOne.tsx'.split('/').pop()!,
            'elements/TabTwo.tsx'
        ]);
        await expect(tabs.getByRole('tab', { selected: true })).toHaveText('elements/TabTwo.tsx');
        await expect(page.locator('.cm-content')).toContainText('unsaved-edit');
        await expect.poll(cursor).toBe(head);
    };
    const mode = (name: string) =>
        page.getByRole('group', { name: 'Editing mode' }).getByText(name, { exact: true }).click();
    await mode('Split');
    await expect(page).toHaveURL(/mode=split/);
    await check();
    await mode('Slides');
    await expect(page).toHaveURL(/mode=slides/);
    await mode('Source');
    await expect(page).toHaveURL(/\/source/);
    await check();
    await page.reload();
    await check();
});

test('an editor opened while editing is held is refused, and opens once it is released', async ({
    page
}) => {
    // The stack's own database (seed.mjs), as a maintenance run would hold editing in it.
    const uri = new URL(
        process.env.SERVER_DATABASE_URL ??
            'mongodb://localhost:37017/vizzy?replicaSet=rs0&directConnection=true'
    );
    test.skip(!['127.0.0.1', 'localhost'].includes(uri.hostname), 'Requires the local harness');
    const client = await MongoClient.connect(uri.href);
    // oxlint-disable-next-line repo/no-direct-db-collection -- Playwright has no in-process gateway.
    const holds = client.db().collection<{ _id: string; reason: string }>('vizzyEditingHolds');
    try {
        await holds.insertOne({ _id: 'editing', reason: 'editor-live-fixes' });
        const { fixtures } = readHarnessManifest();
        await page.goto(
            `/quarry/editor/${fixtures.interactionProjectId}/${fixtures.interactionCommitId}/${fixtures.interactionSlideId}`
        );
        await expect(
            page.getByText('Editing is paused while stored slides are updated').first()
        ).toBeVisible({ timeout: 20_000 });
    } finally {
        await holds.deleteOne({ _id: 'editing', reason: 'editor-live-fixes' });
        await client.close();
    }
    await openInteractionEditor(page);
});

test('⌘S in Split saves the pane that has focus', async ({ page }) => {
    await openInteractionEditor(page, '?mode=slides');
    // An unsaved change in the shared code, so the code has something to save.
    const marker = 'save-pane-' + Date.now().toString(36);
    await writeElement(page, 'ProbeTwo', marker);
    await openInteractionEditor(page, '?mode=split&entry=element%2FProbeTwo');
    await expectSourceOpen(page, 'ProbeTwo', marker);
    const dialog = page.getByRole('dialog', { name: 'Save version' });

    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+s');
    await expect(dialog).toContainText('Saves the shared code on');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await page.locator('#slate').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+s');
    await expect(dialog).toContainText('Keeps the slides and settings');
});

test('the Split divider lets the code take most of the height', async ({ page }) => {
    await openInteractionEditor(page, '?mode=split');
    const divider = page.getByRole('separator', { name: 'Resize slide and source' });
    const heights = () =>
        page.evaluate(() => {
            const height = (id: string) =>
                document.querySelector(`[data-panel][id="${id}"]`)!.getBoundingClientRect().height;
            return { slide: height('split-slide'), source: height('split-source') };
        });
    const box = (await divider.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, 0, { steps: 8 });
    await page.mouse.up();
    const up = await heights();
    expect(up.slide).toBeLessThanOrEqual(170);
    expect(up.source / (up.slide + up.source)).toBeGreaterThan(0.6);
    await divider.focus();
    await page.keyboard.press('End');
    const down = await heights();
    expect(down.source).toBeGreaterThanOrEqual(150);
    expect(down.source).toBeLessThanOrEqual(170);
});

for (const scheme of ['light', 'dark'] as const)
    test(`code editor menus and hints have their own surface (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await openInteractionEditor(page, '?mode=slides');
        await writeElement(page, 'Styled', 'styled-marker');
        await openInteractionEditor(page, '?mode=split&entry=element%2FStyled');
        await expect(page.locator('.cm-content')).toContainText('styled-marker');
        await page.locator('.cm-line').first().click();
        await page.keyboard.press('End');
        await page.keyboard.press('Enter');
        await page.keyboard.type('defineEl');
        await page.keyboard.press('Control+Space');
        const menu = page.locator('.cm-tooltip-autocomplete');
        await expect(menu).toBeVisible();
        const look = await menu.evaluate((el) => {
            const raised = getComputedStyle(document.documentElement)
                .getPropertyValue('--raised')
                .trim();
            const probe = document.createElement('div');
            probe.style.backgroundColor = raised;
            document.body.append(probe);
            const expected = getComputedStyle(probe).backgroundColor;
            probe.remove();
            const selected = el.querySelector('li[aria-selected]');
            return {
                background: getComputedStyle(el).backgroundColor,
                expected,
                selected: selected ? getComputedStyle(selected).backgroundColor : null
            };
        });
        expect(look.background).toBe(look.expected);
        expect(look.selected).not.toBe('rgba(0, 0, 0, 0)');
        await page.keyboard.press('Escape');
        // The menu sits below the line, not over the code being typed.
        const caret = (await page.locator('.cm-activeLine').boundingBox())!;
        await page.keyboard.press('Control+Space');
        // CodeMirror parks a new menu off screen until its next measure, then places it.
        await expect
            .poll(async () => (await menu.boundingBox())?.y)
            .toBeGreaterThanOrEqual(caret.y + caret.height - 1);
    });
