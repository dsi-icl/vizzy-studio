import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

// The harness editor owns the project but is not a trusted publisher.
test.use({ storageState: actorStorageState('user_editor') });
test('a project editor without publishing access controls its test runs (decision 13d)', async ({
    page
}) => {
    const base = '/api/projects/' + readHarnessManifest().fixtures.editorProjectId + '/workspace/';
    const status = await page.request.get(base + 'preview-runtime');
    expect(status.ok()).toBe(true);
    expect((await status.json()).canControl).toBe(true);
    // An unknown action is refused as malformed, never for want of publishing access.
    const control = await page.request.post(base + 'preview-runtime', {
        headers: { 'x-vizzy-workspace': '1' },
        data: { action: 'unknown' }
    });
    expect(control.status()).not.toBe(403);
});
