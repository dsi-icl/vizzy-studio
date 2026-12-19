import { expect, test } from 'playwright/test';

import { actorStorageState } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

test('the Studio tab shows its whole keyboard focus ring inside the bar', async ({
    page
}, testInfo) => {
    await page.goto('/quarry');
    const studio = page
        .getByRole('navigation', { name: 'Product' })
        .getByRole('link', { name: 'Studio', exact: true });
    await expect(studio).toHaveAttribute('aria-current', 'page');
    await expect(async () => {
        await page.keyboard.press('Tab');
        await expect(studio).toBeFocused({ timeout: 100 });
    }).toPass({ timeout: 10000 });

    // Where the ring is drawn: the tab's own outline, or an outline on its ::before.
    const shown = await studio.evaluate((el) => {
        const link = el.getBoundingClientRect();
        const drawn = (style: CSSStyleDeclaration) =>
            style.outlineStyle !== 'none' &&
            parseFloat(style.outlineWidth) > 0 &&
            style.outlineColor !== 'rgba(0, 0, 0, 0)';
        const around = (
            box: { top: number; bottom: number; left: number; right: number },
            style: CSSStyleDeclaration
        ) => {
            const out = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
            return {
                top: box.top - out,
                bottom: box.bottom + out,
                left: box.left - out,
                right: box.right + out
            };
        };
        const rings = [];
        const own = getComputedStyle(el);
        if (drawn(own)) rings.push(around(link, own));
        const before = getComputedStyle(el, '::before');
        if (before.content !== 'none' && before.position === 'absolute' && drawn(before)) {
            rings.push(
                around(
                    {
                        top: link.top + parseFloat(before.top),
                        bottom: link.bottom - parseFloat(before.bottom),
                        left: link.left + parseFloat(before.left),
                        right: link.right - parseFloat(before.right)
                    },
                    before
                )
            );
        }
        const bar = el.closest('header')!.getBoundingClientRect();
        return { rings, bar: { top: bar.top, bottom: bar.bottom } };
    });
    await testInfo.attach('studio-tab-focus', {
        body: await studio.locator('xpath=ancestor::header').screenshot(),
        contentType: 'image/png'
    });
    expect(shown.rings).toHaveLength(1);
    const [ring] = shown.rings;
    // Clear of the bar's top and bottom edges (and the current tab's underline) on both sides.
    expect(ring.top).toBeGreaterThanOrEqual(shown.bar.top + 4);
    expect(ring.bottom).toBeLessThanOrEqual(shown.bar.bottom - 4);
});
