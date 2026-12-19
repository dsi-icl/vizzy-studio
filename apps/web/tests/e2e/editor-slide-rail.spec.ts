import { expect, test, type Page } from 'playwright/test';

import { actorStorageState, readHarnessManifest, waitForCanvasReady } from '../support/harness';

test.use({
    storageState: actorStorageState('user_editor'),
    viewport: { width: 1280, height: 720 }
});

/** Opens the 2 × 1 slide rail fixture (18 slides; slide 3 runs a screen program). */
async function openRail(page: Page, slide = 'slide-rail-1') {
    const { fixtures } = readHarnessManifest();
    await page.goto(
        `/quarry/editor/${fixtures.slideRailProjectId}/${fixtures.slideRailCommitId}/${slide}`
    );
    await expect(page.getByText('Loading slide...')).toBeHidden();
    await waitForCanvasReady(page, '#slate canvas');
    return page.getByRole('navigation', { name: 'Slides' });
}

/** The rail row of the slide at a place, by its accessible name. */
const row = (page: Page, n: number) =>
    page
        .getByRole('navigation', { name: 'Slides' })
        .getByRole('button', { name: new RegExp(`^Slide ${n}: `) });

/** The slide titles in rail order. */
const order = (page: Page) =>
    page
        .getByRole('navigation', { name: 'Slides' })
        .locator('[data-slide-title]')
        .allTextContents();

test('thumbnails draw only once their row is in view', async ({ page }) => {
    await openRail(page);
    const thumb = (n: number) => row(page, n).locator('[data-slide-thumb]');
    await expect(thumb(1)).toHaveAttribute('data-slide-thumb', 'drawn');
    await expect(thumb(1).locator('canvas').first()).toBeAttached();
    // The last rows are below the rail's fold: nothing drawn there yet.
    await expect(row(page, 18)).not.toBeInViewport();
    await expect(thumb(18)).toHaveAttribute('data-slide-thumb', 'skeleton');
    await expect(thumb(18).locator('canvas')).toHaveCount(0);
    await row(page, 18).scrollIntoViewIfNeeded();
    await expect(thumb(18)).toHaveAttribute('data-slide-thumb', 'drawn');
    await expect(thumb(18).locator('canvas').first()).toBeAttached();
});

test('a thumbnail has the format’s proportion', async ({ page }) => {
    await openRail(page);
    for (const n of [1, 2]) {
        const box = (await row(page, n).locator('[data-slide-thumb]').boundingBox())!;
        // 2 × 1 screens of 1920 × 1080.
        expect(box.width / box.height).toBeCloseTo((2 * 1920) / 1080, 1);
        expect(box.width).toBeGreaterThan(100);
    }
});

test('the code mark and the live background show only where a slide runs code', async ({
    page
}) => {
    await openRail(page);
    const code = row(page, 3);
    await expect(code).toHaveAccessibleName(
        'Slide 3: Reading the maps, contains code, live background HeatMap · night'
    );
    await expect(code.locator('[data-slide-code]')).toHaveText('</>');
    await expect(code.locator('[data-slide-program]')).toHaveText('HeatMap · night');
    await expect(row(page, 2)).toHaveAccessibleName('Slide 2: Measuring surface heat');
    await expect(row(page, 2).locator('[data-slide-code], [data-slide-program]')).toHaveCount(0);
});

test('the current slide is marked as the Layers list marks its selection', async ({ page }) => {
    await openRail(page);
    const current = row(page, 1).locator('[aria-current="true"]');
    await expect(current).toBeVisible();
    // Its title shows; other titles are a tooltip.
    await expect(current.locator('[data-slide-title]')).toBeVisible();
    await expect(row(page, 2).locator('[data-slide-title]')).toBeHidden();
    await row(page, 2).hover();
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText(
        'Measuring surface heat'
    );

    await page.getByRole('tab', { name: 'Layers' }).click();
    const layers = page.getByRole('tabpanel', { name: 'Layers' });
    await layers.getByRole('button').first().click();
    const layer = layers.locator('[aria-current="true"]');
    await expect(layer).toBeVisible();
    const look = (target: typeof layer) =>
        target.evaluate((node) => {
            const style = getComputedStyle(node);
            return [style.backgroundColor, style.borderTopColor, style.borderRadius];
        });
    const marked = await look(layer);
    expect(await look(current)).toEqual(marked);
    expect(await look(row(page, 2).locator('div').first())).not.toEqual(marked);
});

test('Shift and ⌘ pick several slides, each with a check', async ({ page }) => {
    await openRail(page);
    await row(page, 2).click({ modifiers: ['ControlOrMeta'] });
    await row(page, 4).click({ modifiers: ['ControlOrMeta'] });
    await expect(row(page, 2)).toHaveAccessibleName(/, selected$/);
    await expect(row(page, 4)).toHaveAccessibleName(/, selected$/);
    await expect(row(page, 3)).not.toHaveAccessibleName(/, selected$/);
    await expect(row(page, 2).locator('[data-slide-thumb] svg')).toHaveCount(1);
    await expect(row(page, 3).locator('[data-slide-thumb] svg')).toHaveCount(0);
    await row(page, 6).click({ modifiers: ['Shift'] });
    for (const n of [4, 5, 6]) await expect(row(page, n)).toHaveAccessibleName(/, selected$/);
    // A plain click opens one slide again.
    await row(page, 5).click();
    await expect(page).toHaveURL(/\/slide-rail-5(\?|$)/);
    await expect(row(page, 4)).not.toHaveAccessibleName(/, selected$/);
});

test('slides reorder by dragging and from Move later and Move earlier', async ({ page }) => {
    await openRail(page);
    const before = await order(page);
    expect(before.slice(0, 3)).toEqual([
        'Twelve capitals, one question',
        'Measuring surface heat',
        'Reading the maps'
    ]);

    // Move later and Move earlier from the row menu.
    await row(page, 1).hover();
    await page.getByRole('button', { name: 'Actions for Twelve capitals, one question' }).click();
    await page.getByRole('menuitem', { name: 'Move later' }).click();
    await expect.poll(() => order(page)).toEqual([before[1], before[0], ...before.slice(2)]);
    await row(page, 2).hover();
    await page.getByRole('button', { name: 'Actions for Twelve capitals, one question' }).click();
    await page.getByRole('menuitem', { name: 'Move earlier' }).click();
    await expect.poll(() => order(page)).toEqual(before);

    // A mouse drags at once: the second slide over the first.
    const drag = async (from: number, to: number) => {
        const a = (await row(page, from).boundingBox())!;
        const b = (await row(page, to).boundingBox())!;
        await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
        await page.mouse.down();
        await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 8, { steps: 4 });
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 4, { steps: 12 });
        await page.mouse.up();
    };
    await drag(2, 1);
    await expect.poll(() => order(page)).toEqual([before[1], before[0], ...before.slice(2)]);
    await drag(2, 1);
    await expect.poll(() => order(page)).toEqual(before);
});
