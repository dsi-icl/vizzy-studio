import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

const control = { headers: { 'x-vizzy-workspace': '1' }, data: {} };

test('only administrators read a project’s Run page or control its services and tasks (decision 60)', async ({
    browser
}) => {
    const base = '/api/projects/' + readHarnessManifest().fixtures.editorProjectId + '/workspace/';
    // The project's owner, not an administrator.
    const owner = await browser.newContext({ storageState: actorStorageState('user_editor') });
    try {
        const { request } = owner;
        expect((await request.get(base + 'run')).status()).toBe(403);
        expect((await request.post(base + 'runtime/services', control)).status()).toBe(403);
        expect((await request.post(base + 'runtime/tasks', control)).status()).toBe(403);
        // Overview and Versions read the release summary: no current runs, owners, logs or standby.
        const overview = await request.get(base + 'runtime');
        expect(overview.ok()).toBe(true);
        const body = await overview.json();
        expect(body.stages).toBeDefined();
        // The project's own upload processing counts.
        expect(Object.keys(body.media).sort()).toEqual([
            'failed',
            'indexing',
            'processing',
            'queued',
            'retry'
        ]);
        for (const key of ['current', 'events', 'canControl'])
            expect(body[key], key).toBeUndefined();
        // Recent activity, without the owning gateway or lease generation.
        expect(Array.isArray(body.recent)).toBe(true);
        for (const row of body.recent)
            for (const key of ['workerNode', 'generation', 'sequence'])
                expect(row[key], key).toBeUndefined();
        for (const service of body.services) {
            expect(service.run).toBeUndefined();
            expect(service.standby).toBeUndefined();
        }
    } finally {
        await owner.close();
    }
    const admin = await browser.newContext({ storageState: actorStorageState('user_admin') });
    try {
        const run = await admin.request.get(base + 'run');
        expect(run.ok()).toBe(true);
        const body = await run.json();
        expect(body.events).toBeDefined();
        expect(body.current).toBeDefined();
        // Past the role check: an empty body is malformed, not forbidden.
        expect((await admin.request.post(base + 'runtime/services', control)).status()).not.toBe(
            403
        );
    } finally {
        await admin.close();
    }
});
