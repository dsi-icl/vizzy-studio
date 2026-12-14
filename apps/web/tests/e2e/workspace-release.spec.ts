import { test, expect } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });
test('configure Bitcoin, compare builds and restore a pin without moving source', async ({
    page
}) => {
    test.setTimeout(100000);
    const uri = new URL(process.env.SERVER_DATABASE_URL ?? 'mongodb://localhost/test');
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !uri.pathname.startsWith('/vizzy_ui_disposable_'),
        'Requires isolated Linux runner and a freshly seeded workspace'
    );
    const f = readHarnessManifest().fixtures;
    const project = f.convergenceProjectId;
    const base = '/api/projects/' + project + '/workspace/';
    const headers = { 'x-vizzy-workspace': '1' };
    const tree = async () => (await page.request.get(base + 'tree')).json();
    const post = async (path: string, data: Record<string, unknown>) => {
        const result = await page.request.post(base + path, { headers, data });
        expect(result.ok(), await result.text()).toBe(true);
        return result.json();
    };
    const starting = await tree();
    expect(starting.dirty).toBe(false);
    await page.goto('/quarry/projects/' + project + '/code');
    await page.locator('summary').filter({ hasText: 'Bitcoin starter' }).click();
    await page.getByRole('button', { name: 'Add Bitcoin starter' }).click();
    await expect(page.getByText('elements/Bitcoin.tsx', { exact: true }).first()).toBeVisible();
    const draft = await tree();
    expect(draft.version).toBe(starting.version + 1);
    const duplicate = await page.request.post(base + 'starters/bitcoin', {
        headers,
        data: { version: draft.version }
    });
    expect(duplicate.status()).toBe(409);
    expect((await tree()).version).toBe(draft.version);
    expect((await (await page.request.get(base + 'feeds/bitcoin')).json()).enabled).toBe(false);
    const first = await post('commits', { version: draft.version, message: 'Bitcoin starter' });
    const editor =
        '/quarry/editor/' + project + '/' + f.convergenceCommitId + '/' + f.convergenceSlideId;
    await page.goto(editor);
    await expect(page.getByText('Editable harness layer', { exact: true })).toBeVisible();
    const insert = page.getByLabel('Insert programmable element');
    await insert.focus();
    await insert.selectOption('vizzy:element/Bitcoin');
    await page.getByRole('button', { name: 'Bitcoin · Settings' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Heading').fill('London tally');
    await dialog.getByLabel('Recent transactions').fill('80');
    await dialog.getByRole('button', { name: 'Apply settings' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Invalid value');
    await dialog.getByLabel('Recent transactions').fill('12');
    await dialog.getByRole('button', { name: 'Apply settings' }).click();
    await expect(dialog).toBeHidden();
    const review = async (version: number) =>
        post('review', { version, stageCommit: f.convergenceCommitId });
    await expect
        .poll(async () => JSON.stringify((await review(first.version)).content), { timeout: 15000 })
        .toContain('London tally');
    const stages = '/quarry/projects/' + project + '/commits';
    async function publish() {
        await page.goto(stages);
        await page.getByRole('button', { name: 'Review and publish' }).first().click();
        await expect(
            page.frameLocator('iframe[title="element/Bitcoin"]').locator('body')
        ).toContainText('London tally', { timeout: 20000 });
        await expect(
            page
                .frameLocator('iframe[title="controller/Project"]')
                .getByRole('button', { name: 'Pause' })
        ).toBeVisible();
        await dialog.locator('summary').filter({ hasText: 'element/Bitcoin' }).click();
        await expect(dialog).toContainText('elements/Bitcoin.tsx');
        await dialog.getByRole('button', { name: 'Pin and publish' }).click();
        await expect(dialog).toBeHidden({ timeout: 20000 });
    }
    await publish();
    const live = await review(first.version);
    expect(live.comparison.changes).toEqual([]);
    const file = 'files/elements/Bitcoin.tsx';
    const old = await (await page.request.get(base + file)).json();
    const edit = await page.request.put(base + file, {
        headers,
        data: {
            version: first.version,
            text: old.text.replace('Outputs per transaction', 'Outputs by transaction')
        }
    });
    expect(edit.ok(), await edit.text()).toBe(true);
    const second = await post('commits', {
        version: (await edit.json()).version,
        message: 'Change chart label'
    });
    const comparison = await review(second.version);
    expect(comparison.comparison.changes).toContainEqual(
        expect.objectContaining({ action: 'Changed', label: 'element/Bitcoin' })
    );
    await publish();
    await page.getByRole('button', { name: 'Compare and restore' }).first().click();
    await expect(dialog).toContainText('Changes from published revision');
    await dialog.getByRole('button', { name: 'Restore pinned release' }).click();
    await expect(dialog).toBeHidden();
    expect((await review(second.version)).published).toBe(live.published);
    expect((await tree()).commit).toBe(second.commit);
});
