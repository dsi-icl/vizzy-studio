import { expect, test, type Page } from 'playwright/test';

import { openInteractionEditor, placeLayers, stagePoint } from '../support/editorStage';
import { actorStorageState } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

const SHAPE_LAYER = {
    numericId: 2,
    type: 'shape',
    shape: 'rectangle',
    config: {
        cx: 360,
        cy: 360,
        width: 300,
        height: 220,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        zIndex: 1,
        visible: true
    },
    fill: '#2563eb',
    strokeColor: '#bfdbfe',
    strokeDash: [],
    strokeWidth: 8
} as const;

test('the snap grid shows only while dragging with Snap on (decision 87)', async ({ page }) => {
    await openInteractionEditor(page);
    await placeLayers(page, [
        { ...SHAPE_LAYER, numericId: 5, config: { ...SHAPE_LAYER.config, cx: 370 } }
    ]);
    const snapLines = () =>
        page.evaluate(() => {
            type Stage = { container: () => HTMLElement; find: (s: string) => unknown[] };
            const stages = (window as unknown as { Konva: { stages: Stage[] } }).Konva.stages;
            return stages.find((s) => s.container().closest('#slate'))!.find('.snap-grid').length;
        });
    const left = () =>
        page.evaluate(() => {
            const { config } = (
                window as unknown as {
                    __EDITOR_ENGINE__: {
                        projected: Map<number, { config: { cx: number; width: number } }>;
                    };
                }
            ).__EDITOR_ENGINE__.projected.get(5)!;
            return config.cx - config.width / 2;
        });
    await expect.poll(left).toBe(220);

    const snap = page.getByRole('button', { name: 'Snap', exact: true });
    if ((await snap.getAttribute('aria-pressed')) !== 'true') await snap.click();
    expect(await snapLines()).toBe(0);

    const start = await stagePoint(page, 370, 360);
    const end = await stagePoint(page, 470, 380);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await expect.poll(snapLines).toBeGreaterThan(0);
    await page.mouse.up();
    await expect.poll(snapLines).toBe(0);
    // The default grid is 16 across a 1920 px screen: 120 px steps.
    await expect.poll(async () => (await left()) % 120).toBe(0);
});

type Background = { kind: string; style?: string; name?: string; noiseSeed?: number };

/** The active slide's one background, and the types of its layers. */
function readBackground(page: Page) {
    return page.evaluate(() => {
        const state = (
            window as unknown as {
                __EDITOR_STORE__: {
                    getState: () => {
                        activeSlideId: string;
                        slides: Array<{ id: string; program?: Background }>;
                        layers: Map<number, { type: string }>;
                    };
                };
            }
        ).__EDITOR_STORE__.getState();
        return {
            background: state.slides.find((s) => s.id === state.activeSlideId)?.program ?? null,
            layerTypes: [...state.layers.values()].map((layer) => layer.type)
        };
    });
}

test('a slide has one background, built-in or from the project (decision 88)', async ({ page }) => {
    await openInteractionEditor(page);
    await page.getByRole('tab', { name: 'Slide', exact: true }).click();
    const field = page.getByRole('combobox', { name: 'Slide background' });
    const settings = page.getByRole('group', { name: 'Background settings' });

    await field.click();
    await page.getByRole('option', { name: 'Waves', exact: true }).click();
    await expect(field).toHaveText('Waves');
    const seed = settings.getByRole('textbox', { name: 'Seed' });
    await seed.fill('77');
    await seed.press('Tab');
    await expect
        .poll(async () => (await readBackground(page)).background)
        .toMatchObject({ kind: 'builtin', style: 'waves', noiseSeed: 77 });

    const name = 'Tides' + Date.now();
    await field.click();
    await page.getByRole('option', { name: 'Create a new screen file…' }).click();
    await page.getByRole('textbox', { name: 'New screen name' }).fill(name);
    await page.getByRole('button', { name: 'Create file' }).click();
    await expect(field).toHaveText(name, { timeout: 15_000 });
    await expect(settings.getByRole('textbox', { name: 'Slide cue' })).toBeVisible();

    const { background, layerTypes } = await readBackground(page);
    expect(background).toEqual({ kind: 'slide', name });
    expect(layerTypes).not.toContain('background');
});
