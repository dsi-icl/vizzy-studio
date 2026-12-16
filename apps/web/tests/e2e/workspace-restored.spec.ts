import { MongoClient, ObjectId } from 'mongodb';
import { test, expect } from 'playwright/test';

import { actorStorageState, installDeviceIdentity, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_admin') });
test('restored installation serves the original release and advances its checkpoint', async ({
    browser,
    page
}) => {
    test.setTimeout(60000);
    test.skip(!process.env.TEST_RESTORED_STATE, 'Run workspace-acceptance.sh --restore');
    const { release, count } = JSON.parse(process.env.TEST_RESTORED_STATE!) as {
        release: string;
        count: number;
    };
    const manifest = readHarnessManifest();
    const wall = manifest.fixtures.galleryWallId;
    const project = manifest.fixtures.workspaceRelease!.project;
    const client = await MongoClient.connect(process.env.SERVER_DATABASE_URL!);
    const blank = { cookies: [], origins: [] };
    const gallery = await browser.newPage({ baseURL: manifest.baseUrl, storageState: blank });
    const screen = await browser.newPage({
        baseURL: process.env.TEST_SECOND_GATEWAY,
        storageState: blank
    });
    try {
        const runs = client.db().collection<{ _id: string; state: string }>('workspaceRuns');
        await expect
            .poll(
                async () => Number((await runs.findOne({ _id: release + ':task:Bound' }))?.state),
                { timeout: 20000 }
            )
            .toBeGreaterThan(count);
        const source = await page.request.get(
            '/api/projects/' +
                project +
                '/workspace/pinned-source?commit=' +
                release +
                '&path=elements%2FChart.tsx'
        );
        expect(source.ok()).toBeTruthy();
        expect(await source.text()).toContain('Sample count');
        await installDeviceIdentity(gallery.context(), {
            kind: 'gallery',
            device: manifest.devices.dev_gallery_active,
            wallId: wall
        });
        // Offscreen programmable frames detach. Enrol the tile containing the
        // restored chart, which is placed at the editor's insertion centre.
        const revision = await client
            .db()
            .collection('commits')
            .findOne({ _id: new ObjectId(release), projectId: new ObjectId(project) });
        const chart = revision?.content.slides[0].layers.find(
            (layer: { url?: string }) => layer.url === 'vizzy:element/Chart'
        );
        expect(chart).toBeDefined();
        const layout = (await client.db().collection('walls').findOne({ wallId: wall }))!
            .layoutTemplate;
        const col = Math.floor(chart.config.cx / layout.screenWidth),
            row = Math.floor(chart.config.cy / layout.screenHeight);
        expect(col >= 0 && col < layout.columns).toBeTruthy();
        expect(row >= 0 && row < layout.rows).toBeTruthy();
        await installDeviceIdentity(screen.context(), {
            kind: 'wall',
            device: manifest.devices.dev_wall_gallery,
            wallId: wall,
            col,
            row
        });
        await gallery.goto('/gallery?w=' + wall + '&c=0&r=0&enroll');
        await gallery
            .locator('button[aria-haspopup="dialog"]')
            .filter({ hasText: 'Harness Workspace Release' })
            .click({ timeout: 12000 });
        await gallery.getByRole('button', { name: 'Load project' }).click();
        await expect
            .poll(async () =>
                (
                    await client.db().collection('walls').findOne({ wallId: wall })
                )?.boundCommitId?.toString()
            )
            .toBe(release);
        await screen.goto('/wall?w=' + wall + '&c=' + col + '&r=' + row);
        await expect(
            screen.frameLocator('iframe[title="element/Chart"]').locator('strong')
        ).toContainText('London tally', { timeout: 15000 });
        await expect(
            gallery
                .frameLocator('iframe[title="Controller for Harness Workspace Release"]')
                .frameLocator('iframe[title="controller/Project"]')
                .getByRole('button', { name: 'Pause' })
        ).toBeVisible();
    } finally {
        await Promise.all([client.close(), gallery.close(), screen.close()]);
    }
});
