import { expect, test, type Page } from 'playwright/test';

import { actorStorageState, readHarnessManifest, waitForCanvasReady } from '../support/harness';

// The size the 2 × 1 format looked wrong at: the wall in a band, a black void under it.
test.use({
    storageState: actorStorageState('user_editor'),
    viewport: { width: 1280, height: 614 }
});

async function open(page: Page, project: 'slideRail' | 'interaction') {
    const { fixtures } = readHarnessManifest();
    const [id, commit, slide] =
        project === 'slideRail'
            ? [fixtures.slideRailProjectId, fixtures.slideRailCommitId, fixtures.slideRailSlideId]
            : [
                  fixtures.interactionProjectId,
                  fixtures.interactionCommitId,
                  fixtures.interactionSlideId
              ];
    await page.goto(`/quarry/editor/${id}/${commit}/${slide}`);
    await expect(page.getByText('Loading slide...')).toBeHidden();
    await waitForCanvasReady(page, '#slate canvas');
}

/** The stage's box within the slot's visible area (without its scroll gutter), and the strip. */
function fit(page: Page) {
    return page.locator('#slate').evaluate((slot) => {
        const view = slot.getBoundingClientRect();
        const stage = slot.querySelector('.editor-composition')!.getBoundingClientRect();
        const strip = slot.closest('main')!.querySelector('.konvajs-content')!;
        return {
            width: slot.clientWidth,
            height: slot.clientHeight,
            left: stage.left - view.left + slot.scrollLeft,
            top: stage.top - view.top,
            stageWidth: stage.width,
            stageHeight: stage.height,
            stripHeight: strip.getBoundingClientRect().height
        };
    });
}

/** The colour on screen at a page point. */
async function colourAt(page: Page, x: number, y: number) {
    const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
    return page.evaluate(async (data) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
    }, png.toString('base64'));
}

test('a 2 × 1 wall is drawn whole, fitted and centred in the canvas', async ({ page }) => {
    await open(page, 'slideRail');
    await expect.poll(async () => (await fit(page)).stageWidth).toBeGreaterThan(100);
    const box = await fit(page);
    // Whole and fitted: as wide as the slot, at the wall's proportion.
    expect(box.stageWidth).toBeLessThanOrEqual(box.width + 1);
    expect(Math.abs(box.stageWidth - box.width)).toBeLessThanOrEqual(2);
    expect(box.stageWidth / box.stageHeight).toBeCloseTo((2 * 1920) / 1080, 1);
    // Centred in the slot, not drawn in a band at its top.
    const below = box.height - box.top - box.stageHeight;
    expect(box.top).toBeGreaterThan(20);
    expect(Math.abs(box.top - below)).toBeLessThanOrEqual(2);
    expect(Math.abs(box.left - (box.width - box.left - box.stageWidth))).toBeLessThanOrEqual(2);
});

test('the whole-wall strip above the canvas is as small as the prototype’s', async ({ page }) => {
    await open(page, 'slideRail');
    await expect.poll(async () => (await fit(page)).stripHeight).toBeGreaterThan(10);
    expect((await fit(page)).stripHeight).toBeLessThanOrEqual(76);
});

test('the slide’s built-in background shows on the canvas, not black', async ({ page }) => {
    await open(page, 'slideRail');
    const stage = page.locator('#slate .editor-composition');
    await expect.poll(async () => (await stage.boundingBox())?.width ?? 0).toBeGreaterThan(100);
    const box = (await stage.boundingBox())!;
    const scale = box.width / (2 * 1920);
    // Slide 1's solid #0f172a, away from its block, the snap grid's 120 px steps and the seam.
    const empty = await colourAt(page, box.x + 3050 * scale, box.y + 250 * scale);
    for (const [i, channel] of [0x0f, 0x17, 0x2a].entries())
        expect(Math.abs(empty[i] - channel)).toBeLessThanOrEqual(3);
});

test('a wall wider than five screens still fills the height and scrolls', async ({ page }) => {
    await open(page, 'interaction');
    const box = await fit(page);
    expect(box.top).toBe(0);
    expect(Math.abs(box.stageHeight - box.height)).toBeLessThanOrEqual(1);
    expect(box.stageWidth).toBeGreaterThan(box.width);
});
