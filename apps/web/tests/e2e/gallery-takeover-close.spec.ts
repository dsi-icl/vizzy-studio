import { expect, test, type BrowserContext, type Page } from 'playwright/test';

import {
    actorStorageState,
    endGalleryPresentation,
    installDeviceIdentity,
    readHarnessManifest,
    readWallRuntimeState,
    waitForCanvasReady,
    waitForWallBusReady,
    waitForWallCleared,
    waitForWallHydrated
} from '../support/harness';

const PROJECT = 'Harness Public Project';

// Final review B: once Studio takes the wall, closing the Gallery card ends nothing and offers
// no Undo that would put the Gallery project back over Studio.
test('closing a Gallery card after a Studio takeover leaves Studio on the wall', async ({
    browser
}) => {
    test.setTimeout(90_000);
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
        await takeover.getByRole('button', { name: 'Allow' }).click();
        await waitForWallHydrated(wallPage, { source: 'live', foregroundLayerCount: 2 });

        // The card is still presenting in the Gallery; ending it there must leave Studio alone.
        const card = galleryPage.getByRole('dialog').filter({ hasText: PROJECT });
        await expect(card).toBeVisible();
        await endGalleryPresentation(galleryPage);
        await expect(card).toBeHidden();
        await expect(galleryPage.getByText('Presentation ended', { exact: true })).toHaveCount(0);
        await expect(galleryPage.getByRole('button', { name: 'Undo' })).toHaveCount(0);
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
