import { expect, test, type Locator, type Page } from 'playwright/test';

import { actorStorageState } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

const PROJECT = 'Harness Formats Project';
const FORMATS = 'Formats: 16 × 4, 2 × 2';
// A light 16 × 9 picture for the seeded hero image, so the chip sits over bright art.
const HERO = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAAAFElEQVR42mP48OYJSYhhVMOg0AAAMnSMEABsyuQAAAAASUVORK5CYII=',
    'base64'
);

/** The Studio projects page, searched down to the seeded project with a hero image and two formats. */
async function openProjects(page: Page) {
    await page.route('**/api/assets/harness-formats-hero_*.webp', (route) =>
        route.fulfill({ contentType: 'image/png', body: HERO })
    );
    await page.goto('/quarry');
    const search = page.getByLabel('Search projects');
    // Hydration gate: the search filters only once the list is interactive.
    await expect(async () => {
        await search.fill('Harness Formats');
        await expect(page.getByText('Harness Editor Project', { exact: true })).toBeHidden({
            timeout: 1000
        });
    }).toPass({ timeout: 10000 });
    return page.getByRole('listitem').filter({ hasText: PROJECT });
}

/** A formats chip shows its formats and names every one of them for assistive technology. */
async function expectChip(chip: Locator) {
    await expect(chip).toHaveCount(1);
    await expect(chip.locator('> [aria-hidden="true"]')).toHaveText('16 × 4·2 × 2');
    await expect(chip.getByText(FORMATS, { exact: true })).toHaveClass(/sr-only/);
}

test('a project card and its list row show every format on one chip', async ({ page }) => {
    const card = await openProjects(page);
    // The card's name for assistive technology carries every format, once.
    await expect(
        card.getByRole('link', { name: `${FORMATS} ${PROJECT}`, exact: true })
    ).toBeVisible();
    const chip = card.locator('[data-slot="formats-chip"]');
    await expectChip(chip);
    // Its glyph is the project's own wall, and the chip fits within the card's art.
    await expect(chip.locator('[data-slot="wall-glyph"]')).toHaveAttribute(
        'aria-label',
        '16 by 4 screens'
    );
    const fits = await chip.evaluate((el) => {
        const art = el.parentElement!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return box.left >= art.left && box.right <= art.right - 8;
    });
    expect(fits).toBe(true);

    await page.getByRole('button', { name: 'Table', exact: true }).click();
    const row = page.getByRole('row').filter({ hasText: PROJECT });
    await expectChip(row.locator('[data-slot="formats-chip"]'));
    await expect(page.getByRole('columnheader', { name: /Formats/ })).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${colorScheme} theme`, () => {
        test.use({ colorScheme });
        test('the formats chip stays above a hero image without hover', async ({ page }) => {
            const card = await openProjects(page);
            await page.mouse.move(0, 0);
            const hero = card.locator('img');
            await expect
                .poll(() =>
                    hero.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)
                )
                .toBeGreaterThan(0);
            await expect(hero).toHaveCSS('opacity', '1');
            // The chip is the wall glyph's positioned ancestor on the art.
            const glyph = card.locator('[data-slot="wall-glyph"]');
            await expect(glyph).toBeVisible();
            const onTop = await glyph.evaluate((el) => {
                const chip = el.closest('span.absolute')!;
                const box = chip.getBoundingClientRect();
                const hit = document.elementFromPoint(
                    box.left + box.width / 2,
                    box.top + box.height / 2
                );
                return {
                    hit: !!hit && chip.contains(hit),
                    background: getComputedStyle(chip).backgroundColor
                };
            });
            expect(onTop.hit).toBe(true);
            // Over the art it keeps the dark scrim in both themes, so it reads on bright pictures.
            expect(onTop.background).toBe('rgba(0, 0, 0, 0.65)');
        });
    });
}
