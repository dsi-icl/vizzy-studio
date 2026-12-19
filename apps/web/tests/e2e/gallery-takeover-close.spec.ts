import { expect, test, type BrowserContext, type Page } from 'playwright/test';

import {
    actorStorageState,
    installDeviceIdentity,
    readHarnessManifest,
    readWallRuntimeState,
    waitForCanvasReady,
    waitForWallBusReady,
    waitForWallCleared,
    waitForWallHydrated
} from '../support/harness';

const PROJECT = 'Harness Public Project';

// Final review B: once Studio takes the wall, the Gallery's card returns to the feed with a
// notice, its controller stops reconnecting, and nothing offers to put the project back.
test('a Gallery that loses its wall to Studio returns its card to the feed and stops its controller', async ({
    browser
}) => {
    test.setTimeout(120_000);
    const manifest = readHarnessManifest();
    const wallId = manifest.fixtures.ownershipWallId;
    const contexts: BrowserContext[] = [];
    const createContext = async (storageState?: string) => {
        const context = await browser.newContext({
            baseURL: manifest.baseUrl,
            ...(storageState ? { storageState } : {}),
            viewport: { width: 1440, height: 900 },
            reducedMotion: 'reduce'
        });
        contexts.push(context);
        return context;
    };
    const unbind = (gallery: Page) =>
        gallery.evaluate((id) => {
            const engine = (
                window as Window & { __GALLERY_ENGINE__?: { unbindWall: (wall: string) => void } }
            ).__GALLERY_ENGINE__;
            if (!engine) throw new Error('Gallery engine was not ready');
            engine.unbindWall(id);
        }, wallId);

    try {
        const wallContext = await createContext();
        await installDeviceIdentity(wallContext, {
            kind: 'wall',
            device: manifest.devices.dev_wall_ownership,
            wallId
        });
        const wallPage = await wallContext.newPage();
        const galleryContext = await createContext();
        await installDeviceIdentity(galleryContext, {
            kind: 'gallery',
            device: manifest.devices.dev_gallery_ownership,
            wallId
        });
        const galleryPage = await galleryContext.newPage();
        await Promise.all([
            wallPage.goto(`/wall?w=${wallId}&c=0&r=0`),
            galleryPage.goto(`/gallery?w=${wallId}&c=0&r=0&enroll`)
        ]);
        await waitForWallBusReady(wallPage);
        await expect(galleryPage.getByText(PROJECT, { exact: true }).first()).toBeVisible();
        await unbind(galleryPage);
        await waitForWallCleared(wallPage);

        await galleryPage
            .locator('button[aria-haspopup="dialog"]')
            .filter({ hasText: PROJECT })
            .click();
        await galleryPage.getByRole('button', { name: 'Show on wall' }).click();
        await waitForWallHydrated(wallPage, { source: 'gallery', foregroundLayerCount: 6 });

        const editorContext = await createContext(actorStorageState('user_editor'));
        const editorPage = await editorContext.newPage();
        await editorPage.goto(
            `/quarry/editor/${manifest.fixtures.publicProjectId}/${manifest.fixtures.publicCommitId}/${manifest.fixtures.galleryAlternateSlideId}`
        );
        await expect(editorPage.getByText('Loading slide...')).toBeHidden();
        await waitForCanvasReady(editorPage, '#slate canvas');
        await expect
            .poll(() =>
                editorPage.evaluate(
                    () =>
                        (window as Window & { __EDITOR_ENGINE__?: { connectionStatus: string } })
                            .__EDITOR_ENGINE__?.connectionStatus ?? null
                )
            )
            .toBe('connected');
        await editorPage.evaluate(
            ({ wall, projectId, commitId, slideId }) => {
                const engine = (
                    window as Window & {
                        __EDITOR_ENGINE__?: {
                            bindWall: (w: string, p: string, c: string, s: string) => void;
                        };
                    }
                ).__EDITOR_ENGINE__;
                if (!engine) throw new Error('Editor engine was not ready');
                engine.bindWall(wall, projectId, commitId, slideId);
            },
            {
                wall: wallId,
                projectId: manifest.fixtures.publicProjectId,
                commitId: manifest.fixtures.publicCommitId,
                slideId: manifest.fixtures.galleryAlternateSlideId
            }
        );
        const takeover = galleryPage.getByRole('alertdialog', {
            name: 'Editor Test wants the wall'
        });
        await expect(takeover).toBeVisible({ timeout: 15_000 });
        const card = galleryPage.getByRole('dialog').filter({ hasText: PROJECT });
        const controller = galleryPage.locator(`iframe[title="Controller for ${PROJECT}"]`);
        await expect(controller).toBeVisible();
        await takeover.getByRole('button', { name: 'Allow' }).click();
        await waitForWallHydrated(wallPage, { source: 'live', foregroundLayerCount: 2 });

        // The Gallery has lost its wall: the card leaves full screen for the feed, says why,
        // and its controller stops connecting.
        await expect(
            galleryPage.getByText('Someone else is presenting on this wall now.', { exact: true })
        ).toBeVisible();
        await expect(controller).toHaveCount(0);
        await expect(card).toBeHidden();
        await expect(galleryPage.getByRole('button', { name: PROJECT })).toBeVisible();
        let sockets = 0;
        galleryPage.on('websocket', () => {
            sockets += 1;
        });
        await galleryPage.waitForTimeout(20_000);
        expect(sockets).toBe(0);
        await expect(galleryPage.getByText('Presentation ended', { exact: true })).toHaveCount(0);
        await expect(galleryPage.getByRole('button', { name: 'Undo' })).toHaveCount(0);
        expect((await readWallRuntimeState(wallPage)).source).toBe('live');

        // The visitor may start again from the feed; reopening the card takes nothing back.
        await galleryPage.getByRole('button', { name: PROJECT }).click();
        await expect(card.getByRole('button', { name: 'Show on wall' })).toBeVisible();
        await galleryPage.keyboard.press('Escape');
        await expect(card).toBeHidden();
        // Long enough for an unbind to reach the wall.
        await galleryPage.waitForTimeout(2_000);
        expect((await readWallRuntimeState(wallPage)).source).toBe('live');

        await editorContext.close();
        contexts.splice(contexts.indexOf(editorContext), 1);
        await waitForWallCleared(wallPage);
    } finally {
        await Promise.all(contexts.map((context) => context.close()));
    }
});

// Flow review 12 and the held-elsewhere guards: a Gallery that lets another Gallery take the
// wall says so, and neither closing its card nor its Undo takes the wall back.
test('a Gallery that gives the wall to another Gallery says so and takes nothing back', async ({
    browser
}) => {
    test.setTimeout(180_000);
    const manifest = readHarnessManifest();
    const wallId = manifest.fixtures.galleryWallId;
    const contexts: BrowserContext[] = [];
    const createContext = async (storageState?: string) => {
        const context = await browser.newContext({
            baseURL: manifest.baseUrl,
            ...(storageState ? { storageState } : {}),
            viewport: { width: 1440, height: 900 },
            reducedMotion: 'reduce'
        });
        contexts.push(context);
        return context;
    };
    const open = async (page: Page, enrolled: boolean) => {
        await page.goto(`/gallery?w=${wallId}&c=0&r=0${enrolled ? '&enroll' : ''}`);
        await expect(page.getByText(PROJECT, { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });
        await expect
            .poll(
                () =>
                    page.evaluate(
                        () =>
                            (window as { __GALLERY_ENGINE__?: { bus?: { ready?: boolean } } })
                                .__GALLERY_ENGINE__?.bus?.ready === true
                    ),
                { timeout: 20_000 }
            )
            .toBe(true);
    };
    const openCard = async (page: Page, title: { hasText: string } | { hasNotText: string }) => {
        const trigger = page.locator('button[aria-haspopup="dialog"]').filter(title).first();
        await trigger.click();
        return page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`);
    };
    const presenting = (page: Page) => page.getByText('Presenting', { exact: true }).first();
    const inController = (page: Page, name: string) =>
        page
            .frameLocator('iframe[title^="Controller for "]')
            .getByRole('button', { name, exact: true });

    try {
        const galleryContext = await createContext();
        await installDeviceIdentity(galleryContext, {
            kind: 'gallery',
            device: manifest.devices.dev_gallery_active,
            wallId
        });
        const a = await galleryContext.newPage();
        const b = await (await createContext(actorStorageState('user_admin'))).newPage();
        await open(a, true);
        await a.evaluate((id) => {
            (
                window as unknown as { __GALLERY_ENGINE__: { unbindWall: (w: string) => void } }
            ).__GALLERY_ENGINE__.unbindWall(id);
        }, wallId);
        await expect(a.getByText('Presenting', { exact: true })).toHaveCount(0, {
            timeout: 10_000
        });
        await a.reload();
        await Promise.all([open(a, true), open(b, false)]);

        // Gallery A presents; Gallery B asks for the wall and A lets it go.
        await (
            await openCard(a, { hasText: PROJECT })
        )
            .getByRole('button', { name: 'Show on wall' })
            .click();
        await expect(presenting(b)).toBeVisible({ timeout: 20_000 });
        await expect(async () => {
            await inController(b, 'Minimise').click({ timeout: 2_000 });
            await expect(b.getByRole('button', { name: 'Minimise', exact: true })).toBeHidden({
                timeout: 2_000
            });
        }).toPass({ timeout: 20_000 });
        await (
            await openCard(b, { hasNotText: PROJECT })
        )
            .getByRole('button', { name: 'Show on wall' })
            .click();
        const ask = a.getByRole('alertdialog', { name: 'Another Gallery wants the wall' });
        await expect(ask).toBeVisible({ timeout: 10_000 });
        await ask.getByRole('button', { name: 'Allow' }).click();

        // A says who took it, its card leaves for the feed, and closing it ended nothing.
        await expect(a.getByText('Loaded from another Gallery', { exact: true })).toBeVisible();
        // A may open B's presentation, as B opened A's; its own controller has stopped.
        await expect(a.locator(`iframe[title="Controller for ${PROJECT}"]`)).toHaveCount(0);
        await expect(b.getByText('Loaded from another Gallery', { exact: true })).toHaveCount(0);
        await a.waitForTimeout(2_000);
        await expect(presenting(b)).toBeVisible();
        await expect(inController(b, 'End presentation now')).toBeVisible({ timeout: 20_000 });

        // B ends; A presents and ends; while A's Undo is offered, B takes the idle wall.
        await expect(async () => {
            await inController(b, 'End presentation now').press('Enter', { timeout: 2_000 });
            await inController(b, 'End presentation now').press('Enter', { timeout: 2_000 });
            await expect(b.getByText('Presenting', { exact: true })).toHaveCount(0, {
                timeout: 5_000
            });
        }).toPass({ timeout: 30_000 });
        await (
            await openCard(a, { hasText: PROJECT })
        )
            .getByRole('button', { name: 'Show on wall' })
            .click();
        await expect(inController(a, 'End presentation now')).toBeVisible({ timeout: 20_000 });
        // B opens A's presentation full screen too; minimised, its feed is in reach again.
        await expect(presenting(b)).toBeVisible({ timeout: 20_000 });
        await expect(async () => {
            await inController(b, 'Minimise').click({ timeout: 2_000 });
            await expect(b.getByRole('button', { name: 'Minimise', exact: true })).toBeHidden({
                timeout: 2_000
            });
        }).toPass({ timeout: 20_000 });
        const next = await openCard(b, { hasNotText: PROJECT });
        await inController(a, 'End presentation now').press('Enter');
        await inController(a, 'End presentation now').press('Enter');
        const undo = a.locator('[data-sonner-toast] button', { hasText: 'Undo' }).last();
        await expect(undo).toBeVisible();
        await next.getByRole('button', { name: 'Show on wall' }).click();
        await expect(presenting(a)).toBeVisible({ timeout: 5_000 });
        await undo.click();
        await expect(a.getByText('The wall is in use by another session')).toBeVisible();
        await a.waitForTimeout(2_000);
        await expect(b.locator('iframe[title^="Controller for "]')).toBeVisible();
        await expect(a.locator(`iframe[title="Controller for ${PROJECT}"]`)).toHaveCount(0);

        // Leave the wall empty: a later spec's Gallery would open B's presentation full screen.
        await b.evaluate((id) => {
            (
                window as unknown as { __GALLERY_ENGINE__: { unbindWall: (w: string) => void } }
            ).__GALLERY_ENGINE__.unbindWall(id);
        }, wallId);
        await expect(b.getByText('Presenting', { exact: true })).toHaveCount(0, {
            timeout: 10_000
        });
    } finally {
        await Promise.all(contexts.map((context) => context.close()));
    }
});
