import { test, expect, type Locator, type Page } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });

const file = 'elements/CodeDiff.tsx';
const unchanged = Array.from({ length: 30 }, (_, i) => '// unchanged line ' + i).join('\n');
const before = `import { defineElement, h } from '@dsi-icl/vizzy-sdk';
const title = 'Ocean currents';
const removed = 1;
${unchanged}
export default defineElement(() => <h1>{title}</h1>);
`;
const after = `import { defineElement, h } from '@dsi-icl/vizzy-sdk';
const title = 'Ocean tides';
${unchanged}
export default defineElement(() => <h1>{title}</h1>);
const added = 2;
`;

/** The text colours of a line's token spans. */
async function colours(line: Locator) {
    return line.evaluate((node) =>
        [...node.querySelectorAll('span')].map((span) => getComputedStyle(span).color)
    );
}

async function background(locator: Locator) {
    return locator.evaluate((node) => getComputedStyle(node).backgroundColor);
}

/** Red, green and blue (0–255) of `rgb(…)` or `color(srgb …)`, ignoring alpha. */
function hue(value: string) {
    const parts = value
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number);
    return value.startsWith('color(') ? parts.map((part) => Math.round(part * 255)) : parts;
}

// Syntax colours, added and removed lines, the changed characters and the folded middle.
async function checkDiff(page: Page, review: Locator, layout: 'split' | 'unified') {
    const diff = review.locator('[data-code-diff="' + layout + '"]');
    await expect(diff.locator('.cm-editor')).toHaveCount(layout === 'split' ? 2 : 1);
    const added = diff.locator('.cm-merge-b .cm-changedLine');
    const removed =
        layout === 'split'
            ? diff.locator('.cm-merge-a .cm-changedLine')
            : diff.locator('.cm-deletedChunk .cm-deletedLine');
    await expect(added.filter({ hasText: "'Ocean tides'" })).toHaveCount(1);
    await expect(added.filter({ hasText: 'const added = 2;' })).toHaveCount(1);
    await expect(removed.filter({ hasText: "'Ocean currents'" })).toHaveCount(1);
    await expect(removed.filter({ hasText: 'const removed = 1;' })).toHaveCount(1);
    await expect(diff.locator('.cm-merge-b .cm-insertedLine').first()).toBeVisible();
    // Only the changed characters are marked within the line.
    await expect(diff.locator('.cm-merge-b .cm-changedText').first()).toHaveText('tide');
    const removedText =
        layout === 'split'
            ? diff.locator('.cm-merge-a .cm-changedText')
            : diff.locator('.cm-deletedChunk .cm-deletedText');
    await expect(removedText.first()).toHaveText('current');
    await expect(diff.locator('.cm-collapsedLines').first()).toBeVisible();
    // Added and removed backgrounds come from the success and danger tokens.
    const tokens = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        const probe = document.createElement('span');
        document.body.append(probe);
        const resolve = (value: string) => {
            probe.style.color = value;
            return getComputedStyle(probe).color;
        };
        const result = {
            ok: resolve(style.getPropertyValue('--ok')),
            err: resolve(style.getPropertyValue('--err')),
            keyword: resolve(style.getPropertyValue('--tk-k')),
            string: resolve(style.getPropertyValue('--tk-s'))
        };
        probe.remove();
        return result;
    });
    expect(hue(await background(added.first()))).toEqual(hue(tokens.ok));
    expect(
        hue(
            await background(
                layout === 'split' ? removed.first() : diff.locator('.cm-deletedChunk')
            )
        )
    ).toEqual(hue(tokens.err));
    // Syntax colours from the editor theme, on both sides.
    expect(await colours(added.filter({ hasText: 'const added' }))).toContain(tokens.keyword);
    expect(await colours(removed.filter({ hasText: "'Ocean currents'" }))).toContain(tokens.string);
}

test('code differences show syntax colours, changed lines and characters', async ({ page }) => {
    test.skip(process.env.TEST_WORKSPACE_RUNNER !== '1', 'Disposable workspace');
    test.setTimeout(60000);
    const id = readHarnessManifest().fixtures.editorProjectId;
    const base = '/api/projects/' + id + '/workspace/';
    const headers = { 'x-vizzy-workspace': '1' };
    const write = async (text: string) => {
        const version = (await (await page.request.get(base + 'tree')).json()).version;
        const res = await page.request.put(base + 'files/' + file, {
            headers,
            data: { version, text }
        });
        expect(res.ok(), await res.text()).toBeTruthy();
    };
    await write(before);
    await page.goto('/quarry/projects/' + id + '/source?file=' + file);
    await expect(page.locator('.cm-content')).toContainText('Ocean currents');
    await write(after);
    await expect(page.getByText(/updated automatically/)).toBeVisible();
    await page.getByRole('button', { name: 'View changes' }).click();
    const review = page.getByRole('dialog', { name: 'Review file changes' });
    for (const dark of [false, true]) {
        await page.evaluate(
            (dark) => document.documentElement.classList.toggle('dark', dark),
            dark
        );
        await page.setViewportSize({ width: 1440, height: 900 });
        await checkDiff(page, review, 'split');
        await page.setViewportSize({ width: 700, height: 900 });
        await checkDiff(page, review, 'unified');
    }
    await review.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Dismiss' }).click();
    const version = (await (await page.request.get(base + 'tree')).json()).version;
    const removed = await page.request.delete(base + 'files/' + file, {
        headers,
        data: { version }
    });
    expect(removed.ok(), await removed.text()).toBeTruthy();
});
