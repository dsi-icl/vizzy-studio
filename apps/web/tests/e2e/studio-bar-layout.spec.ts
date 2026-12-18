import { expect, test, type Page } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

type Mode = 'slides' | 'split' | 'source';

function modeUrl(mode: Mode) {
    const { fixtures } = readHarnessManifest();
    const project = fixtures.interactionProjectId;
    return mode === 'source'
        ? `/quarry/projects/${project}/source`
        : `/quarry/editor/${project}/${fixtures.interactionCommitId}/${fixtures.interactionSlideId}?mode=${mode}`;
}

/** Where the Studio bar's controls sit, and whether the bar holds them on one line. */
async function measureBar(page: Page) {
    const bar = page.getByRole('region', { name: 'Presentation' });
    await expect(bar.getByRole('group', { name: 'Editing mode' })).toBeVisible();
    return bar.evaluate((section) => {
        const box = (el: Element | null) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return r.width
                ? { x: Math.round(r.x), y: r.y, width: r.width, height: r.height }
                : null;
        };
        const controls = [...section.querySelectorAll('a, button, output, select')]
            .map(box)
            .filter((b) => b !== null);
        const middles = controls.map((b) => b.y + b.height / 2);
        return {
            height: section.getBoundingClientRect().height,
            overflow: section.scrollWidth > section.clientWidth,
            right: Math.max(...controls.map((b) => b.x + b.width)),
            spread: Math.max(...middles) - Math.min(...middles),
            modes: box(section.querySelector('[aria-label="Editing mode"]')),
            publish: box(
                [...section.querySelectorAll('button')].find(
                    (b) => b.textContent?.trim() === 'Publish…'
                ) ?? null
            ),
            more: box(section.querySelector('[aria-label="More actions"]'))
        };
    });
}

for (const width of [1440, 1024]) {
    test(`the Studio bar keeps one line and its place in every mode at ${width} px`, async ({
        page
    }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        const seen: Record<string, Awaited<ReturnType<typeof measureBar>>> = {};
        for (const mode of ['slides', 'split', 'source'] as const) {
            await page.goto(modeUrl(mode));
            const bar = await measureBar(page);
            seen[mode] = bar;
            expect(bar.overflow, mode).toBe(false);
            expect(bar.right, mode).toBeLessThanOrEqual(width);
            // One row: every control centred on the same line.
            expect(bar.spread, mode).toBeLessThan(4);
            expect(bar.publish, mode).not.toBeNull();
            expect(bar.more, mode).toBeNull();
            await testInfo.attach(`studio-bar-${mode}-${width}`, {
                body: await page.getByRole('region', { name: 'Presentation' }).screenshot(),
                contentType: 'image/png'
            });
        }
        // Changing mode moves neither the mode switch nor Publish….
        for (const mode of ['split', 'source'] as const) {
            expect(seen[mode].modes!.x, mode).toBe(seen.slides.modes!.x);
            expect(seen[mode].publish!.x, mode).toBe(seen.slides.publish!.x);
            expect(seen[mode].height, mode).toBe(seen.slides.height);
        }
    });
}

test('below 1024 px Save version and Publish… move into the bar menu', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto(modeUrl('slides'));
    const bar = await measureBar(page);
    expect(bar.overflow).toBe(false);
    expect(bar.spread).toBeLessThan(4);
    expect(bar.publish).toBeNull();
    const region = page.getByRole('region', { name: 'Presentation' });
    await expect(region.getByRole('button', { name: 'Save version' })).toBeHidden();
    await region.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Publish…' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Save version' }).click();
    await expect(page.getByRole('dialog', { name: 'Save version' })).toBeVisible();
});

test('the bar note gives way first and keeps its full text as a tooltip', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.goto(modeUrl('slides'));
    const note = page.getByRole('region', { name: 'Presentation' }).locator('output');
    await expect(note).toHaveCount(1);
    const shown = await note.evaluate((el) => ({
        title: el.getAttribute('title'),
        text: el.textContent,
        truncates: getComputedStyle(el).textOverflow === 'ellipsis'
    }));
    expect(shown.title).toBe(shown.text);
    expect(shown.truncates).toBe(true);
});
