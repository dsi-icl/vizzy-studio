import { test, expect } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin'), viewport: { width: 1560, height: 940 } });
test('preview project screens, backgrounds and both controller scopes', async ({ page }) => {
    test.skip(process.env.TEST_WORKSPACE_RUNNER !== '1', 'Disposable workspace');
    test.setTimeout(60000);
    const id = readHarnessManifest().fixtures.editorProjectId;
    const base = '/api/projects/' + id + '/workspace/';
    const views = [
        ['project/screen.tsx', 'application/Project', 'Tidal atlas'],
        ['slides/Ocean/screen.tsx', 'slide/Ocean', 'Ocean currents'],
        ['project/controller.tsx', 'controller/Project', 'Atlas controls'],
        ['slides/Ocean/controller.tsx', 'controller/Ocean', 'Ocean controls']
    ];
    for (const [file, entry, label] of views) {
        const controller = entry.startsWith('controller/');
        const text = controller
            ? `import { defineElement, h, dispatch } from '@dsi-icl/vizzy-sdk'

export default defineElement(() => (
  <main style="height:100vh;background:#112943;color:white;padding:24px;font:16px system-ui">
    <small>EXPEDITION / 01</small>
    <h2>${label}</h2>
    <button style="padding:12px 24px;border:0;border-radius:8px;background:aquamarine"
      onClick={async (e) => {
        const button = e.currentTarget
        try { await dispatch({ action: 'play' }) }
        catch { button.textContent = 'No live backend' }
      }}>
      Play currents
    </button>
  </main>
))`
            : `import { defineElement, h } from '@dsi-icl/vizzy-sdk'

export default defineElement(({ col, row, layout }) => (
  <main style="height:100vh;color:white;padding:9vw;font:4vw system-ui;
    background:radial-gradient(circle at 85% 65%,#36d9bc,#196994 40%,#10223e 80%)">
    <small>EXPEDITION / 01</small>
    <h1>${label}</h1>
    Screen {col + 1} · Row {row + 1} / {layout.rows}
  </main>
))`;
        const version = (await (await page.request.get(base + 'tree')).json()).version;
        const res = await page.request.put(base + 'files/' + file, {
            headers: { 'x-vizzy-workspace': '1' },
            data: { version, text }
        });
        expect(res.ok(), await res.text()).toBeTruthy();
        await page.goto('/quarry/projects/' + id + '/source?file=' + file);
        const frame = page.frameLocator('iframe[title="' + entry + '"]');
        await expect(frame.getByText(label)).toBeVisible({ timeout: 12000 });
        if (!controller) await expect(frame.getByText(/Screen 1 · Row 1/)).toBeVisible();
        if (process.env.STUDIO_SHOTS)
            await page.screenshot({
                path: process.env.STUDIO_SHOTS + '/' + entry.replace('/', '-') + '.png'
            });
        if (controller) {
            await frame.getByRole('button').click();
            await expect(frame.getByRole('button')).toHaveText('No live backend');
        }
    }
});
