import assert from 'node:assert/strict';

import { chromium } from 'playwright';
const base = 'http://localhost:3670';
const b = await chromium.launch();
try {
    const p = await b.newPage({ viewport: { width: 1400, height: 920 } });
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(base + '/dev');
    await p.getByText('Dual display', { exact: true }).waitFor();
    await p.getByText('editor@example.test', { exact: true }).click();
    await p.waitForFunction(
        () =>
            document.querySelector<HTMLInputElement>('input[type="email"]')?.value ===
            'editor@example.test'
    );
    await p.goto(base + '/dev');
    await p.locator('article').filter({ hasText: 'Dual display' }).getByText('Launch wall').click();
    await p
        .locator('iframe[title^="controller"]')
        .contentFrame()
        .getByText(/Nothing to control just yet|Panel coordinates/)
        .first()
        .waitFor({ timeout: 35000 });
    await p.waitForFunction(
        () =>
            document.querySelectorAll('iframe[title^="wall"]').length === 2 &&
            Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[title^="wall"]')).every(
                (f) => f.contentWindow?.location.pathname === '/wall'
            )
    );
    const pages = p.frames().filter((f) => f.url().startsWith(base + '/wall?'));
    assert.equal(pages.length, 2);
    const loaded = await pages[0].evaluate(() =>
        Boolean((window as any).__WALL_ENGINE__?.boundSource)
    );
    if (!loaded) {
        const pop = p.waitForEvent('popup');
        await p.getByText('Wall gallery', { exact: true }).click();
        const g = await pop;
        await g
            .getByText(/2×1 stages/)
            .first()
            .waitFor({ timeout: 15000 });
        await g
            .locator('button[aria-haspopup="dialog"]')
            .filter({ hasText: 'Dual panorama' })
            .click({ timeout: 18000 });
        await g.getByRole('button', { name: 'Load project' }).click({ timeout: 8000 });
    }
    for (const f of pages)
        await f.waitForFunction(
            () => {
                const e = (window as any).__WALL_ENGINE__;
                return e?.boundSource === 'gallery' && e.layers.size >= 4;
            },
            null,
            { timeout: 15000 }
        );
    const ctl = p.locator('iframe[title^="controller"]').contentFrame();
    await ctl.getByRole('button', { name: 'Panel coordinates' }).waitFor();
    console.log('Loaded on both wall peers with active controller');
    await p.waitForTimeout(800);

    assert.deepEqual(errors, []);
} finally {
    await b.close();
}
