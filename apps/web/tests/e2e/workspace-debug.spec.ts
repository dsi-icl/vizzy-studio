import { test, expect } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });
test('server dry run maps an exception and keeps test logs out of live history', async ({
    page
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
    await page.goto('/quarry/projects/' + id + '/code?file=' + path);
    await page.getByRole('button', { name: 'Build', exact: true }).click();
    await page.getByRole('button', { name: 'Run test' }).click();
    const output = page.getByRole('region', { name: 'Test server entry' });
    await expect(output).toContainText(path + ':3:');
    await expect(output).toContainText('warn test only');
    await expect(output).toContainText('sample failure');
    await page.getByRole('button', { name: 'Runtime', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Published stages' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Project services' })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('heading', { name: 'Bound walls' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Runtime activity' })).not.toContainText(
        'test only'
    );
});
