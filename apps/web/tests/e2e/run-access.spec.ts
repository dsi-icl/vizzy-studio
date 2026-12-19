import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test('only administrators read a project’s full runtime report (decision 60)', async ({
    browser
}) => {
    const runtime =
        '/api/projects/' + readHarnessManifest().fixtures.editorProjectId + '/workspace/runtime';
    // The project's owner, not an administrator: Overview and Versions read the summary only.
    const owner = await browser.newContext({ storageState: actorStorageState('user_editor') });
    try {
        const response = await owner.request.get(runtime);
        expect(response.ok()).toBe(true);
        const body = await response.json();
        expect(body.stages).toBeDefined();
        for (const key of ['recent', 'current', 'events', 'canControl'])
            expect(body[key], key).toBeUndefined();
        for (const service of body.services) {
            expect(service.run).toBeUndefined();
            expect(service.standby).toBeUndefined();
        }
    } finally {
        await owner.close();
    }
    const admin = await browser.newContext({ storageState: actorStorageState('user_admin') });
    try {
        const body = await (await admin.request.get(runtime)).json();
        expect(body.events).toBeDefined();
        expect(body.current).toBeDefined();
    } finally {
        await admin.close();
    }
});
