import { expect, test, type Browser, type BrowserContext, type Page } from 'playwright/test';

import {
    actorStorageState,
    endGalleryPresentation,
    installDeviceIdentity,
    readHarnessManifest,
    waitForWallBusReady,
    waitForWallCleared,
    waitForWallHydrated,
    type HarnessManifest
} from '../support/harness';

// Decided room behaviour (decision 5 and the gallery register): a presentation survives its
// screens reloading, only the room or an operator gives a wall away, and every refusal says why.

const PUBLIC_PROJECT = 'Harness Public Project';

type Engine = {
    sendJSON: (message: unknown) => boolean | void;
    unbindWall: (wallId: string) => void;
    onBindWallResult: (
        callback: (result: { requestId: string; reason?: string }) => void
    ) => () => void;
};

async function newContext(
    browser: Browser,
    manifest: HarnessManifest,
    options: { kind?: 'wall' | 'gallery'; storageState?: string } = {}
): Promise<BrowserContext> {
    const context = await browser.newContext({
        baseURL: manifest.baseUrl,
        viewport: { width: 1440, height: 900 },
        locale: 'en-GB',
        timezoneId: 'Europe/London',
        reducedMotion: 'reduce',
        ...(options.storageState ? { storageState: options.storageState } : {})
    });
    if (options.kind)
        await installDeviceIdentity(context, {
            kind: options.kind,
            device:
                options.kind === 'wall'
                    ? manifest.devices.dev_wall_gallery
                    : manifest.devices.dev_gallery_active,
            wallId: manifest.fixtures.galleryWallId
        });
    return context;
}

async function openGallery(page: Page, wallId: string, enrolled = true) {
    await page.goto(`/gallery?w=${wallId}&c=0&r=0${enrolled ? '&enroll' : ''}`);
    await expect(page.getByText(PUBLIC_PROJECT, { exact: true }).first()).toBeVisible({
        timeout: 20_000
    });
    await expect
        .poll(
            () =>
                page.evaluate(() =>
                    Boolean((window as { __GALLERY_ENGINE__?: unknown }).__GALLERY_ENGINE__)
                ),
            {
                timeout: 20_000
            }
        )
        .toBe(true);
}

/** Start from an idle wall through the Gallery's own channel. */
async function clearWall(gallery: Page, wallId: string) {
    await gallery.evaluate((id) => {
        (window as unknown as { __GALLERY_ENGINE__: Engine }).__GALLERY_ENGINE__.unbindWall(id);
    }, wallId);
}

async function showProject(gallery: Page, title: { hasText: string } | { hasNotText: string }) {
    await gallery.locator('button[aria-haspopup="dialog"]').filter(title).first().click();
    await gallery.getByRole('button', { name: 'Show on wall' }).click();
}

/** Hold to end lives in the presentation's own side bar, or in its controller frame. */
async function inController(gallery: Page, name: string) {
    const own = gallery.getByRole('button', { name, exact: true });
    return (await own.count())
        ? own
        : gallery.frameLocator('iframe[title^="Controller for "]').getByRole('button', {
              name,
              exact: true
          });
}

test('a presentation stays on the wall while its screens reload (GAL-56)', async ({ browser }) => {
    test.setTimeout(90_000);
    const manifest = readHarnessManifest();
    const wallId = manifest.fixtures.galleryWallId;
    const contexts = [
        await newContext(browser, manifest, { kind: 'gallery' }),
        await newContext(browser, manifest, { kind: 'wall' })
    ];
    try {
        const gallery = await contexts[0].newPage();
        let wall = await contexts[1].newPage();
        await Promise.all([openGallery(gallery, wallId), wall.goto(`/wall?w=${wallId}&c=0&r=0`)]);
        await waitForWallBusReady(wall);
        await clearWall(gallery, wallId);
        await waitForWallCleared(wall);
        await showProject(gallery, { hasText: PUBLIC_PROJECT });
        await waitForWallHydrated(wall, { source: 'gallery', foregroundLayerCount: 6 });

        // Every screen goes away for longer than the old 5 s release.
        await wall.close();
        await gallery.waitForTimeout(7_000);
        await expect(gallery.getByText('Presenting', { exact: true }).first()).toBeVisible();

        // The screen returns to the same presentation.
        wall = await contexts[1].newPage();
        await wall.goto(`/wall?w=${wallId}&c=0&r=0`);
        await waitForWallBusReady(wall);
        await waitForWallHydrated(wall, { source: 'gallery', foregroundLayerCount: 6 });
        await endGalleryPresentation(gallery);
        await waitForWallCleared(wall);
    } finally {
        for (const context of contexts) await context.close();
    }
});

test('the server refuses a Gallery bind whose layout the wall does not take, and says so (GAL-20, GAL-23)', async ({
    browser
}) => {
    const manifest = readHarnessManifest();
    const { galleryWallId, multiWallProjectId, multiWallCommitId, multiWallSlideId } =
        manifest.fixtures;
    const context = await newContext(browser, manifest, { kind: 'gallery' });
    try {
        const gallery = await context.newPage();
        await openGallery(gallery, galleryWallId);
        // A 2 × 2 presentation for the 16 × 4 Gallery wall.
        const reason = await gallery.evaluate(
            ({ wallId, projectId, commitId, slideId }) =>
                new Promise<string | undefined>((resolve, reject) => {
                    const engine = (window as unknown as { __GALLERY_ENGINE__: Engine })
                        .__GALLERY_ENGINE__;
                    const requestId = 'layout-' + Date.now();
                    const timer = setTimeout(
                        () => reject(new Error('No bind_wall_result')),
                        10_000
                    );
                    engine.onBindWallResult((result) => {
                        if (result.requestId !== requestId) return;
                        clearTimeout(timer);
                        resolve(result.reason);
                    });
                    engine.sendJSON({
                        type: 'bind_wall',
                        requestId,
                        wallId,
                        projectId,
                        commitId,
                        slideId
                    });
                }),
            {
                wallId: galleryWallId,
                projectId: multiWallProjectId,
                commitId: multiWallCommitId,
                slideId: multiWallSlideId
            }
        );
        expect(reason).toBe('layout_mismatch');
    } finally {
        await context.close();
    }
});

test('no role shows a draft on a wall that does not accept drafts (PLT-23, PLT-84)', async ({
    browser
}) => {
    const manifest = readHarnessManifest();
    const { editorProjectId, editorCommitId, editorSlideId, controllerWallId } = manifest.fixtures;
    const context = await newContext(browser, manifest, {
        storageState: actorStorageState('user_admin')
    });
    try {
        const studio = await context.newPage();
        await studio.goto(`/quarry/editor/${editorProjectId}/${editorCommitId}/${editorSlideId}`);
        await expect(studio.locator('.konvajs-content canvas').first()).toBeAttached({
            timeout: 20_000
        });
        const result = await studio.evaluate(
            ({ wallId, projectId, commitId, slideId }) =>
                new Promise<{ allow: boolean; reason?: string }>((resolve, reject) => {
                    const engine = (
                        window as unknown as {
                            __EDITOR_ENGINE__: {
                                sendJSON: (message: unknown) => boolean;
                                onBindOverride: (
                                    callback: (r: {
                                        type: string;
                                        requestId: string;
                                        allow?: boolean;
                                        reason?: string;
                                    }) => void
                                ) => () => void;
                            };
                        }
                    ).__EDITOR_ENGINE__;
                    const requestId = 'draft-' + Date.now();
                    const timer = setTimeout(() => reject(new Error('No answer')), 10_000);
                    engine.onBindOverride((r) => {
                        if (r.requestId !== requestId || r.type !== 'bind_override_result') return;
                        clearTimeout(timer);
                        resolve({ allow: r.allow === true, reason: r.reason });
                    });
                    engine.sendJSON({
                        type: 'request_bind_wall',
                        requestId,
                        wallId,
                        projectId,
                        commitId,
                        slideId
                    });
                }),
            {
                wallId: controllerWallId,
                projectId: editorProjectId,
                commitId: editorCommitId,
                slideId: editorSlideId
            }
        );
        // An administrator is refused like everyone else; the wall's setting decides.
        expect(result).toEqual({ allow: false, reason: 'denied' });
    } finally {
        await context.close();
    }
});

test('a second Gallery asks the room, and the hold and its alternative behave as decided (#12, #16, GAL-36, GAL-38, GAL-45)', async ({
    browser
}) => {
    test.setTimeout(120_000);
    const manifest = readHarnessManifest();
    const wallId = manifest.fixtures.galleryWallId;
    const contexts = [
        await newContext(browser, manifest, { kind: 'gallery' }),
        await newContext(browser, manifest, { storageState: actorStorageState('user_admin') })
    ];
    try {
        const [a, b] = [await contexts[0].newPage(), await contexts[1].newPage()];
        await Promise.all([openGallery(a, wallId), openGallery(b, wallId, false)]);
        await clearWall(a, wallId);
        await showProject(a, { hasText: PUBLIC_PROJECT });
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });

        // Flow review #12: Gallery B asks; the Gallery presenting decides.
        await showProject(b, { hasNotText: PUBLIC_PROJECT });
        const card = a.getByRole('alertdialog', { name: 'Another Gallery wants the wall' });
        await expect(card).toBeVisible({ timeout: 10_000 });
        // GAL-45: the card is the only announcement; no toast repeats it.
        await expect(a.getByText(/wants to take over/)).toHaveCount(0);
        await expect(card.getByRole('button', { name: 'Keep' })).toBeFocused();
        // GAL-45: Esc means Keep.
        await a.keyboard.press('Escape');
        await expect(card).toBeHidden();
        await expect(a.getByText('You kept the wall')).toBeVisible();
        await expect(
            b.getByRole('alert').filter({
                hasText: 'Nothing changed, because the Gallery presenting on this wall kept it.'
            })
        ).toBeVisible({ timeout: 10_000 });
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible();

        // Flow review #16: a short tap says how the control works and ends nothing.
        const hold = await inController(a, 'Hold to end the presentation');
        await hold.click();
        await expect(
            (await inController(a, 'Hold to end the presentation'))
                .locator('xpath=..')
                .getByText('Press and hold to end', { exact: true })
        ).toBeVisible();
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible();

        // GAL-36: a second finger neither restarts nor cancels the hold.
        await hold.dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true, button: 0 });
        await hold.dispatchEvent('pointerdown', { pointerId: 2, isPrimary: false, button: 0 });
        await hold.dispatchEvent('pointerup', { pointerId: 2, isPrimary: false, button: 0 });
        await expect(a.getByText('Presentation ended').first()).toBeVisible({ timeout: 5_000 });
        await hold.dispatchEvent('pointerup', { pointerId: 1, isPrimary: true, button: 0 });
        await a.getByRole('button', { name: 'Undo' }).click();
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });

        // GAL-38: the first press arms, the second ends and moves focus to Undo.
        const endNow = await inController(a, 'End presentation now');
        await endNow.focus();
        await endNow.press('Enter');
        await a.waitForTimeout(1_500);
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible();
        await endNow.press('Enter');
        await expect(a.getByText('Presentation ended').first()).toBeVisible();
        await expect(a.getByRole('button', { name: 'Undo' })).toBeFocused();
    } finally {
        for (const context of contexts) await context.close();
    }
});
