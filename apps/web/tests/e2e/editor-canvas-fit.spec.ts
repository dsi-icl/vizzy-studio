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
