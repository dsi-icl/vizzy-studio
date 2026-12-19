import { expect, type Page } from 'playwright/test';

import { readHarnessManifest, waitForCanvasReady } from './harness';

/** Stage helpers shared by the slide tool specs (decisions 87 to 89). */

/** Opens the interaction fixture's slide in the editor and waits for the live connection. */
export async function openInteractionEditor(page: Page, search = '') {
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

/** Adds new layers through the editor's own creation path, and selects them. */
export async function placeLayers(page: Page, layers: readonly Record<string, unknown>[]) {
    const ids = layers.map((layer) => Number(layer.numericId));
    await page.evaluate((layers) => {
        const harnessWindow = window as unknown as {
            __EDITOR_STORE__: { getState: () => { upsertLayer: (layer: unknown) => void } };
            __EDITOR_ENGINE__: { createLayer: (origin: string, layer: unknown) => void };
        };
        for (const layer of layers) {
            harnessWindow.__EDITOR_STORE__.getState().upsertLayer(layer);
            harnessWindow.__EDITOR_ENGINE__.createLayer('test:editor_stage', layer);
        }
    }, layers);
    // Select only once the server holds them: its reply would otherwise reset the selection.
    await expect
        .poll(() =>
            page.evaluate((ids) => {
                const { projected } = (
                    window as unknown as {
                        __EDITOR_ENGINE__: { projected: Map<number, unknown> };
                    }
                ).__EDITOR_ENGINE__;
                return ids.every((id) => projected.has(id));
            }, ids)
        )
        .toBe(true);
    await page.evaluate((ids) => {
        (
            window as unknown as {
                __EDITOR_STORE__: { setState: (state: { selectedLayerIds: string[] }) => void };
            }
        ).__EDITOR_STORE__.setState({ selectedLayerIds: ids.map(String) });
    }, ids);
}

/** Page coordinates of a stage point, or of a Transformer anchor when `anchor` is given. */
export async function stagePoint(page: Page, x: number, y: number, anchor?: string) {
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
