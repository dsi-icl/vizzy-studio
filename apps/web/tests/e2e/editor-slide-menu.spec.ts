import { expect, test, type Page } from 'playwright/test';

import { openInteractionEditor, placeLayers, stagePoint } from '../support/editorStage';
import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

const shape = (numericId: number, cx: number, cy: number) => ({
    numericId,
    type: 'shape',
    shape: 'rectangle',
    config: {
        cx,
        cy,
        width: 200,
        height: 160,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: numericId,
        visible: true
    },
    fill: '#2563eb',
    strokeColor: '#bfdbfe',
    strokeDash: [],
    strokeWidth: 8
});

type Projected = {
    type: string;
    fill?: string;
    config: { cx: number; cy: number; width: number; height: number; zIndex: number };
};

/** The layers the live connection holds, by id. */
function projected(page: Page) {
    return page.evaluate(() =>
        Object.fromEntries(
            (window as unknown as { __EDITOR_ENGINE__: { projected: Map<number, Projected> } })
                .__EDITOR_ENGINE__.projected
        )
    ) as Promise<Record<string, Projected>>;
}

function deselect(page: Page) {
    return page.evaluate(() =>
        (
            window as unknown as { __EDITOR_STORE__: { setState: (s: unknown) => void } }
        ).__EDITOR_STORE__.setState({ selectedLayerIds: [] })
    );
}

function selection(page: Page) {
    return page.evaluate(
        () =>
            (
                window as unknown as {
                    __EDITOR_STORE__: { getState: () => { selectedLayerIds: string[] } };
                }
            ).__EDITOR_STORE__.getState().selectedLayerIds
    );
}

/** Right-clicks a wall point on the stage and returns the slide menu. */
async function rightClick(page: Page, x: number, y: number) {
    const point = await stagePoint(page, x, y);
    await page.mouse.click(point.x, point.y, { button: 'right' });
    const menu = page.getByRole('menu', { name: 'Slide menu' });
    await expect(menu).toBeVisible();
    return menu;
}

test('right-click selects a shape and its fill changes from the menu (decision 89)', async ({
    page
}) => {
    await openInteractionEditor(page);
    await placeLayers(page, [shape(71, 400, 800)]);
    await deselect(page);

    const menu = await rightClick(page, 400, 800);
    expect(await selection(page)).toEqual(['71']);
    // What the kind can do comes first; full controls stay in the inspector.
    await expect(menu.getByRole('menuitem').first()).toHaveText(/Fill/);
    await menu.getByRole('menuitem', { name: /Fill/ }).hover();
    await page.getByRole('menuitem', { name: 'Fill none' }).click();
    await expect.poll(async () => (await projected(page))['71']?.fill).toBe('transparent');
});

test('Arrange moves a shape back one place (decision 89)', async ({ page }) => {
    await openInteractionEditor(page);
    await placeLayers(page, [shape(72, 900, 800), shape(73, 960, 840)]);
    await deselect(page);
    const z = async () => {
        const layers = await projected(page);
        return layers['73'].config.zIndex > layers['72'].config.zIndex ? 'above' : 'below';
    };
    await expect.poll(z).toBe('above');

    const menu = await rightClick(page, 1030, 880);
    expect(await selection(page)).toEqual(['73']);
    await menu.getByRole('menuitem', { name: 'Arrange' }).hover();
    const backward = page.getByRole('menuitem', { name: /Send backward/ });
    await expect(backward).toContainText('⌘[');
    await backward.click();
    await expect.poll(z).toBe('below');
});

test('Align lines up a multi-selection from the menu (decision 89)', async ({ page }) => {
    await openInteractionEditor(page);
    await placeLayers(page, [shape(74, 1400, 800), shape(75, 1520, 1000), shape(76, 1700, 1200)]);

    // Right-clicking a selected layer keeps the whole selection.
    const menu = await rightClick(page, 1520, 1000);
    expect([...(await selection(page))].sort()).toEqual(['74', '75', '76']);
    await expect(menu.getByRole('menuitem', { name: 'Rename…' })).toHaveCount(0);
    await menu.getByRole('menuitem', { name: 'Align' }).hover();
    await page.getByRole('menuitem', { name: 'Align left edges' }).click();
    await expect
        .poll(async () => {
            const layers = await projected(page);
            return ['74', '75', '76'].map((id) => layers[id].config.cx);
        })
        .toEqual([1400, 1400, 1400]);
});

test('Paste on empty stage puts the copy at the pointer (decision 89)', async ({
    page,
    context
}) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openInteractionEditor(page);
    await placeLayers(page, [shape(77, 300, 300)]);
    await page.keyboard.press('ControlOrMeta+c');
    await deselect(page);

    const before = Object.keys(await projected(page));
    const menu = await rightClick(page, 2400, 800);
    expect(await selection(page)).toEqual([]);
    await expect(menu.getByRole('menuitem', { name: 'Add here' })).toBeVisible();
    await menu.getByRole('menuitem', { name: /^Paste/ }).click();
    // The pointer lands on whole screen pixels: up to one screen pixel, in wall pixels, apart.
    const pixel = await page.evaluate(() => {
        type Stage = { container: () => HTMLElement; scaleX: () => number };
        const stages = (window as unknown as { Konva: { stages: Stage[] } }).Konva.stages;
        return 1 / stages.find((s) => s.container().closest('#slate'))!.scaleX();
    });
    await expect
        .poll(async () => {
            const layers = await projected(page);
            const added = Object.keys(layers).filter((id) => !before.includes(id));
            return added.map((id) => [
                layers[id].type,
                Math.abs(layers[id].config.cx - 2400) <= pixel,
                Math.abs(layers[id].config.cy - 800) <= pixel
            ]);
        })
        .toEqual([['shape', true, true]]);
});

test('Edit code opens a live element’s file in Split (decision 89)', async ({ page }) => {
    const { fixtures } = readHarnessManifest();
    const base = '/api/projects/' + fixtures.interactionProjectId + '/workspace/';
    const tree = await (await page.request.get(base + 'tree')).json();
    const marker = 'slide-menu-marker';
    const written = await page.request.put(base + 'files/elements/MenuProbe.tsx', {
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
    expect(written.ok(), await written.text()).toBeTruthy();

    await openInteractionEditor(page, '?mode=slides');
    await placeLayers(page, [
        {
            numericId: 78,
            type: 'web',
            url: 'vizzy:element/MenuProbe',
            programValues: {},
            scale: 1,
            config: { ...shape(78, 3200, 800).config, width: 600, height: 400 }
        }
    ]);
    await deselect(page);
    const menu = await rightClick(page, 3200, 800);
    await menu.getByRole('menuitem', { name: 'Edit code' }).click();
    await expect(page).toHaveURL(/mode=split/);
    await expect(page.getByText('elements/MenuProbe.tsx', { exact: true })).toBeVisible();
    await expect(page.locator('.cm-content')).toContainText(marker);
});

test('text editing keeps the browser’s own menu (decision 89)', async ({ page }) => {
    await openInteractionEditor(page);
    await page.keyboard.press('t');
    const at = await stagePoint(page, 2400, 1200);
    await page.mouse.click(at.x, at.y);
    const editor = page.locator('[contenteditable="true"]').first();
    await page.evaluate(() => {
        const store = (
            window as unknown as {
                __EDITOR_STORE__: {
                    getState: () => {
                        selectedLayerIds: string[];
                        startTextEditing: (id: number) => void;
                    };
                };
            }
        ).__EDITOR_STORE__.getState();
        store.startTextEditing(Number(store.selectedLayerIds[0]));
    });
    await expect(editor).toBeVisible();
    const prevented = await editor.evaluate((node) => {
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        node.dispatchEvent(event);
        return event.defaultPrevented;
    });
    expect(prevented).toBe(false);
    await expect(page.getByRole('menu', { name: 'Slide menu' })).toHaveCount(0);
});

test('Rename in a slide row menu keeps the title field focused (decision 89)', async ({ page }) => {
    await openInteractionEditor(page);
    const name = await page.evaluate(() => {
        const s = (
            window as unknown as {
                __EDITOR_STORE__: {
                    getState: () => {
                        activeSlideId: string;
                        slides: { id: string; name: string }[];
                    };
                };
            }
        ).__EDITOR_STORE__.getState();
        return s.slides.find((slide) => slide.id === s.activeSlideId)!.name;
    });
    await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    // The inspector's Slide tab has its own title field; this is the row's inline one.
    const title = page.getByTestId('studio-left').getByRole('textbox', { name: 'Slide title' });
    await expect(title).toBeFocused();
    await expect(title).toHaveValue(name);
    // Escape leaves the shared fixture's title as it was.
    await title.press('Escape');
    await expect(title).toHaveCount(0);
    await expect(
        page.getByRole('button', { name: `Actions for ${name}`, exact: true })
    ).toBeAttached();
});

test('pasted long text gets a box tall enough to show it (decision 89)', async ({ page }) => {
    await openInteractionEditor(page);
    const before = Object.keys(await projected(page));
    await page.evaluate(() => {
        const data = new DataTransfer();
        data.setData('text/plain', 'Spring tide 6.2 m at the harbour mouth, neap tide 3.1 m');
        document.body.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
        );
    });
    await expect
        .poll(async () => {
            const layers = await projected(page);
            const added = Object.keys(layers).filter((id) => !before.includes(id));
            return added.map((id) => [layers[id].type, layers[id].config.height > 600]);
        })
        .toEqual([['text', true]]);
});

test('right-clicking a slide row opens its menu at the pointer (decision 89)', async ({ page }) => {
    await openInteractionEditor(page);
    const row = page.locator('[aria-current="true"]').filter({
        has: page.getByRole('button', { name: /^Actions for / })
    });
    const box = (await row.boundingBox())!;
    const pointer = { x: box.x + 24, y: box.y + box.height / 2 };
    await page.mouse.click(pointer.x, pointer.y, { button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
    const placed = (await menu.boundingBox())!;
    expect(Math.abs(placed.x - pointer.x)).toBeLessThan(8);
    expect(Math.abs(placed.y - pointer.y)).toBeLessThan(8);
});

test('a new shape lands where the slide is clicked', async ({ page }) => {
    await openInteractionEditor(page);
    const before = Object.keys(await projected(page));
    await page.keyboard.press('r');
    // Arming the tool adds nothing until the slide is clicked.
    await expect(page.locator('#slate canvas').first()).toBeVisible();
    expect(Object.keys(await projected(page))).toEqual(before);

    const at = await stagePoint(page, 1600, 1000);
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => (await selection(page)).length).toBe(1);
    const [id] = await selection(page);
    expect(before).not.toContain(id);
    await expect
        .poll(async () => {
            const layer = (await projected(page))[id];
            return layer && [Math.round(layer.config.cx / 20), Math.round(layer.config.cy / 20)];
        })
        .toEqual([80, 50]);
});
