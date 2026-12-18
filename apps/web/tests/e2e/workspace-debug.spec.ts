import { test, expect } from 'playwright/test';

import { actorStorageState, readHarnessManifest, waitForFonts } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });
test('server dry run maps an exception and keeps test logs out of live history', async ({
    page,
    browser
}) => {
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Requires an isolated Linux runner and disposable database'
    );
    const id = readHarnessManifest().fixtures.convergenceProjectId;
    const base = '/api/projects/' + id + '/workspace/';
    const path = 'server/functions/DebugProbe.ts';
    const headers = { 'x-vizzy-workspace': '1' };
    const tree = await (await page.request.get(base + 'tree')).json();
    expect(tree.dirty).toBe(false);
    const write = await page.request.put(base + 'files/' + path, {
        headers,
        data: {
            version: tree.version,
            text: "export default function probe() {\n console.warn('test only');\n throw Error('sample failure');\n}"
        }
    });
    expect(write.ok(), await write.text()).toBe(true);
    const commit = await page.request.post(base + 'commits', {
        headers,
        data: { version: (await write.json()).version, message: 'Add diagnostic fixture' }
    });
    expect(commit.ok(), await commit.text()).toBe(true);
    const url = '/quarry/projects/' + id + '/source?file=' + path;
    // A second actor edits the committed file via Studio on the other gateway.
    const author = await browser.newPage({
        baseURL: process.env.TEST_SECOND_GATEWAY,
        storageState: actorStorageState('user_editor')
    });
    test.setTimeout(90000);
    try {
        const moduleResponse = author.waitForResponse(
            async (response) =>
                response.request().resourceType() === 'script' &&
                response.ok() &&
                (await response.text()).includes('cm-content')
        );
        await author.goto(url);
        const modulePath = new URL((await moduleResponse).url()).pathname;
        await page.route('**' + modulePath, (route) => route.abort('failed'), { times: 1 });
        const editor = author.locator('.cm-content');
        await expect(editor).toContainText('sample failure');
        await editor.click();
        await author.keyboard.press('Control+End');
        await author.keyboard.insertText(' // reviewed by project owner');
        await expect(author.getByText('Saved draft', { exact: true })).toBeVisible();
        await author.reload();
        await expect(editor).toContainText('reviewed by project owner');
        await author.getByRole('button', { name: 'Commit changes' }).click();
        await author
            .getByPlaceholder('Describe this revision')
            .fill('Document the diagnostic fixture');
        await author.getByRole('button', { name: 'Commit all' }).click({ timeout: 10000 });
        await expect(
            author.getByRole('button', { name: 'Test & release', exact: true })
        ).toBeEnabled();
    } finally {
        await author.close();
    }
    await page.goto(url);
    await expect(page.getByRole('button', { name: 'Test & release', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Reload editor' }).click({ timeout: 15000 });
    await expect(page.locator('.cm-content')).toContainText('reviewed by project owner');
    await page.getByRole('button', { name: 'Test & release', exact: true }).click();
    await page.getByRole('button', { name: 'Run test' }).click();
    const output = page.getByRole('region', { name: 'Test server entry' });
    await expect(output).toContainText(path + ':3:');
    await expect(output).toContainText('warn test only');
    await expect(output).toContainText('sample failure');
    await waitForFonts(page);
    if (process.platform === 'linux') {
        await output.locator('pre').evaluate((node) => {
            node.textContent =
                node.textContent?.replace(/"durationMs": [\d.]+/, '"durationMs": 100') ?? '';
        });
        await expect(output).toHaveScreenshot('studio-dry-run.png');
    }
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Runtime', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Published stages' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Project services' })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('heading', { name: 'Bound walls' })).toBeVisible();
    const activity = page.getByRole('region', { name: 'Runtime activity' });
    await expect(activity).toBeVisible();
    if (process.platform === 'linux') {
        const deployment = page.getByRole('region', { name: 'Current deployment' });
        await deployment.evaluate((node) =>
            node.scrollIntoView({ block: 'center', behavior: 'instant' })
        );
        const workers = deployment.locator('p').filter({ hasText: 'free slots' });
        for (const node of ['test-29486', 'test-29487']) await expect(workers).toContainText(node);
        // Slot consumption and placement order can change between refreshes.
        await workers.evaluate((node) => {
            node.textContent =
                node.textContent
                    ?.split(' / ')
                    .sort()
                    .join(' / ')
                    .replace(/\d+ free slots/g, '16 free slots') ?? '';
        });
        await expect(deployment).toHaveScreenshot('studio-runtime-narrow.png');
    }
    await expect(page.getByRole('region', { name: 'Runtime activity' })).not.toContainText(
        'test only'
    );
});

test('draft backend and service tests restore only their isolated state', async ({ page }) => {
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Requires a disposable workspace'
    );
    const id = readHarnessManifest().fixtures.convergenceProjectId;
    const base = '/api/projects/' + id + '/workspace/';
    const tree = async () => (await page.request.get(base + 'tree')).json();
    const before = await tree();
    for (const path of ['server/index.ts', 'server/services/Demo.ts']) {
        const write = await page.request.put(base + 'files/' + path, {
            headers: { 'x-vizzy-workspace': '1' },
            data: {
                version: (await tree()).version,
                text: 'export default (state)=>({count:(state.count??0)+1})'
            }
        });
        expect(write.ok(), await write.text()).toBeTruthy();
        await page.goto('/quarry/projects/' + id + '/source?file=' + path);
        await page.getByRole('button', { name: 'Test & release' }).click({ timeout: 20000 });
        const run = page.getByRole('button', { name: 'Run test' });
        await run.click();
        await page.getByRole('button', { name: 'Load last test state' }).click();
        const sample = JSON.parse(await page.getByLabel('Sample JSON').inputValue());
        expect(sample.state).toEqual({ count: 1 });
        await run.click();
        await expect(page.getByRole('region', { name: 'Test server entry' })).toContainText(
            '"count": 2'
        );
        await page.getByRole('button', { name: 'Forget checkpoint' }).click();
        await expect(page.getByRole('button', { name: 'Load last test state' })).toHaveCount(0);
    }
    expect((await tree()).commit).toBe(before.commit);
});
