import {
    expect,
    test,
    type Browser,
    type BrowserContext,
    type Locator,
    type Page
} from 'playwright/test';

import {
    actorStorageState,
    endGalleryPresentation,
    installDeviceIdentity,
    readHarnessManifest,
    waitForCanvasReady,
    waitForWallBusReady,
    waitForWallCleared,
    waitForWallHydrated,
    type HarnessManifest
} from '../support/harness';

// Decided room behaviour (decision 5 and the gallery register): a presentation survives its
// screens reloading, only the room or an operator gives a wall away, and every refusal says why.

const PUBLIC_PROJECT = 'Harness Public Project';
/** `GALLERY_RECONNECT_GRACE_MS` in server/bus/bus.takeover.ts. */
const GALLERY_GRACE_MS = 15_000;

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
                // The engine is replaced while the page settles; wait for an authenticated one.
                page.evaluate(
                    () =>
                        (window as { __GALLERY_ENGINE__?: { bus?: { ready?: boolean } } })
                            .__GALLERY_ENGINE__?.bus?.ready === true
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
    const card = gallery.locator('button[aria-haspopup="dialog"]').filter(title).first();
    await card.click();
    // A minimised presentation keeps its own Show on wall; use the opened card's.
    const content = await card.getAttribute('aria-controls');
    await gallery
        .locator(`[id="${content}"]`)
        .getByRole('button', { name: 'Show on wall' })
        .click();
}

/** The standard controller draws Minimise and Hold to end in its own frame's side bar. */
async function inController(gallery: Page, name: string) {
    const framed = gallery
        .frameLocator('iframe[title^="Controller for "]')
        .getByRole('button', { name, exact: true });
    await framed.waitFor({ state: 'attached', timeout: 20_000 });
    return framed;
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
        await expect
            .poll(
                () =>
                    studio.evaluate(
                        () =>
                            (window as { __EDITOR_ENGINE__?: { bus?: { ready?: boolean } } })
                                .__EDITOR_ENGINE__?.bus?.ready === true
                    ),
                { timeout: 20_000 }
            )
            .toBe(true);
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
                    // Sent again each second until the editor has joined its project's scope;
                    // before that the bus drops the request unanswered.
                    const asked = new Set<string>();
                    const ask = () => {
                        const requestId = 'draft-' + Date.now();
                        asked.add(requestId);
                        engine.sendJSON({
                            type: 'request_bind_wall',
                            requestId,
                            wallId,
                            projectId,
                            commitId,
                            slideId
                        });
                    };
                    const retry = setInterval(ask, 1_000);
                    const timer = setTimeout(() => {
                        clearInterval(retry);
                        reject(new Error('No answer'));
                    }, 15_000);
                    engine.onBindOverride((r) => {
                        if (!asked.has(r.requestId) || r.type !== 'bind_override_result') return;
                        clearTimeout(timer);
                        clearInterval(retry);
                        resolve({ allow: r.allow === true, reason: r.reason });
                    });
                    ask();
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
        // Start from an idle wall, then open both Galleries on it.
        await openGallery(a, wallId);
        await clearWall(a, wallId);
        await expect(a.getByText('Presenting', { exact: true })).toHaveCount(0, {
            timeout: 10_000
        });
        await a.reload();
        await Promise.all([openGallery(a, wallId), openGallery(b, wallId, false)]);
        await showProject(a, { hasText: PUBLIC_PROJECT });
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });

        // Flow review #12: Gallery B asks; the Gallery presenting decides. B first sets aside
        // the presentation it is shown, as a visitor would, to pick another project.
        await expect(b.getByText('Presenting', { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });
        await expect(async () => {
            await (await inController(b, 'Minimise')).click({ timeout: 2_000 });
            await expect(b.getByRole('button', { name: 'Minimise', exact: true })).toBeHidden({
                timeout: 2_000
            });
        }).toPass({ timeout: 20_000 });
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
        const slot = (await inController(a, 'Hold to end the presentation')).locator('xpath=..');
        // The label under the control changes, and a screen reader hears the same hint.
        await expect(
            slot.locator('[aria-hidden="true"]', { hasText: 'Press and hold to end' })
        ).toBeVisible();
        await expect(slot.locator('[aria-live]', { hasText: 'Press and hold to end' })).toHaveCount(
            1
        );
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible();

        // GAL-36: a second finger neither restarts nor cancels the hold.
        await hold.dispatchEvent('pointerdown', { pointerId: 1, isPrimary: true, button: 0 });
        await hold.dispatchEvent('pointerdown', { pointerId: 2, isPrimary: false, button: 0 });
        await hold.dispatchEvent('pointerup', { pointerId: 2, isPrimary: false, button: 0 });
        await expect(a.getByText('Presentation ended').first()).toBeVisible({ timeout: 5_000 });
        await expect(a.getByRole('button', { name: 'Undo' })).toBeVisible();

        await showProject(a, { hasText: PUBLIC_PROJECT });
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });

        // GAL-38: the first press arms, the second ends and moves focus to Undo. The controller
        // finishes loading its slides first; its side bar is drawn afresh when it does.
        await expect(
            a
                .frameLocator('iframe[title^="Controller for "]')
                .getByRole('button', { name: /Rendering baseline/ })
        ).toBeVisible({ timeout: 20_000 });
        const endNow = await inController(a, 'End presentation now');
        await endNow.focus();
        await endNow.press('Enter');
        await expect(
            endNow.locator('xpath=..').locator('[aria-live]', {
                hasText: 'Press again to end the presentation for the room'
            })
        ).toHaveCount(1);
        await a.waitForTimeout(1_500);
        await expect(a.getByText('Presenting', { exact: true }).first()).toBeVisible();
        await expect(
            endNow.locator('xpath=..').locator('[aria-live]', {
                hasText: 'Press again to end the presentation for the room'
            })
        ).toHaveCount(1);
        await endNow.press('Enter');
        // The card closes and the wall goes dark.
        await expect(a.locator('iframe[title^="Controller for "]')).toHaveCount(0);
        await expect(a.getByText('Presenting', { exact: true })).toHaveCount(0);
        // Focus moves to this end's Undo (an earlier end's toast may still be showing).
        await expect(a.locator('[data-sonner-toast] button:focus')).toHaveText('Undo');
    } finally {
        for (const context of contexts) await context.close();
    }
});

test('the takeover card counts down the time left, even on a kiosk clock running ahead (countdown basis)', async ({
    browser
}) => {
    test.setTimeout(90_000);
    const manifest = readHarnessManifest();
    const wallId = manifest.fixtures.galleryWallId;
    const contexts = [
        await newContext(browser, manifest, { kind: 'gallery' }),
        await newContext(browser, manifest, { storageState: actorStorageState('user_admin') })
    ];
    try {
        const [a, b] = [await contexts[0].newPage(), await contexts[1].newPage()];
        // The presenting kiosk's clock is 25 s ahead of the server.
        await a.clock.setSystemTime(Date.now() + 25_000);
        await openGallery(a, wallId);
        await clearWall(a, wallId);
        await expect(a.getByText('Presenting', { exact: true })).toHaveCount(0, {
            timeout: 10_000
        });
        await a.reload();
        await Promise.all([openGallery(a, wallId), openGallery(b, wallId, false)]);
        await showProject(a, { hasText: PUBLIC_PROJECT });
        await expect(b.getByText('Presenting', { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });
        await expect(async () => {
            await (await inController(b, 'Minimise')).click({ timeout: 2_000 });
            await expect(b.getByRole('button', { name: 'Minimise', exact: true })).toBeHidden({
                timeout: 2_000
            });
        }).toPass({ timeout: 20_000 });
        await showProject(b, { hasNotText: PUBLIC_PROJECT });

        const card = a.getByRole('alertdialog', { name: 'Another Gallery wants the wall' });
        await expect(card).toBeVisible({ timeout: 10_000 });
        await expect(card.getByText(/1[5-9] s left to answer|20 s left to answer/)).toBeVisible();
        // Still asking a few seconds later: the skew did not lapse it.
        await a.waitForTimeout(3_000);
        await expect(card).toBeVisible();
        await card.getByRole('button', { name: 'Keep' }).click();
        await expect(card).toBeHidden();
        await endGalleryPresentation(a);
    } finally {
        for (const context of contexts) await context.close();
    }
});

// GAL-47, GAL-48: a Gallery reloading within the grace is still the room; one gone past it is not.
test('Studio asks a Gallery that is reloading, and goes live directly once it is gone (GAL-47)', async ({
    browser
}) => {
    test.setTimeout(120_000);
    const manifest = readHarnessManifest();
    const {
        ownershipWallId,
        publicProjectId,
        publicCommitId,
        publicSlideId,
        galleryAlternateSlideId
    } = manifest.fixtures;
    const wallName = 'Test Ownership Wall';
    const galleryContext = await newContext(browser, manifest);
    await installDeviceIdentity(galleryContext, {
        kind: 'gallery',
        device: manifest.devices.dev_gallery_ownership,
        wallId: ownershipWallId
    });
    const studioContext = await newContext(browser, manifest, {
        storageState: actorStorageState('user_editor')
    });
    // Studio shows itself live only while the wall has a screen connected.
    const wallContext = await newContext(browser, manifest);
    await installDeviceIdentity(wallContext, {
        kind: 'wall',
        device: manifest.devices.dev_wall_ownership,
        wallId: ownershipWallId
    });
    try {
        const screen = await wallContext.newPage();
        await screen.goto(`/wall?w=${ownershipWallId}&c=0&r=0`);
        await waitForWallBusReady(screen);
        let gallery = await galleryContext.newPage();
        await openGallery(gallery, ownershipWallId);
        await clearWall(gallery, ownershipWallId);
        await expect(gallery.getByText('Presenting', { exact: true })).toHaveCount(0, {
            timeout: 10_000
        });
        await gallery.reload();
        await openGallery(gallery, ownershipWallId);
        await showProject(gallery, { hasText: PUBLIC_PROJECT });
        await expect(gallery.getByText('Presenting', { exact: true }).first()).toBeVisible({
            timeout: 20_000
        });

        const studio = await studioContext.newPage();
        await studio.goto(
            `/quarry/editor/${publicProjectId}/${publicCommitId}/${galleryAlternateSlideId}`
        );
        await waitForCanvasReady(studio, '#slate canvas');
        const ask = async (expected: Locator) => {
            await studio.locator('button[title="Show on wall"]').click();
            const wall = studio.getByRole('button', { name: new RegExp(wallName) });
            await wall.click();
            // No screen of the wall is connected: the picker asks for a second click.
            const offline = studio.getByText('Click again to bind while offline');
            await expect(expected.or(offline)).toBeVisible({ timeout: 15_000 });
            if (await offline.isVisible()) await wall.click();
            await expect(expected).toBeVisible({ timeout: 15_000 });
        };
        const live = studio.getByText(`LIVE on ${wallName}`);
        const stopLive = async () => {
            await studio.getByRole('button', { name: 'Stop live' }).click();
            await studio
                .getByRole('alertdialog')
                .getByRole('button', { name: 'Stop live' })
                .click();
            await expect(live).toBeHidden({ timeout: 15_000 });
        };

        // Reloading: the Gallery has gone for a moment when Studio asks. The room is still asked,
        // and the Gallery that comes back answers.
        await gallery.close();
        await ask(studio.getByText(`Asking the room on ${wallName}`));
        gallery = await galleryContext.newPage();
        await gallery.goto(`/gallery?w=${ownershipWallId}&c=0&r=0&enroll`);
        const takeover = gallery.getByRole('alertdialog', { name: 'Editor Test wants the wall' });
        await expect(takeover).toBeVisible({ timeout: 15_000 });
        await takeover.getByRole('button', { name: 'Allow' }).click();
        await expect(live).toBeVisible({ timeout: 15_000 });
        await stopLive();

        // Gone past the grace: someone else's live session holds the wall and there is nobody
        // to ask, so Studio goes live at once and says why (no 20 s wait for a timeout).
        await gallery.close();
        const other = await (
            await newContext(browser, manifest, { storageState: actorStorageState('user_admin') })
        ).newPage();
        await other.goto(`/quarry/editor/${publicProjectId}/${publicCommitId}/${publicSlideId}`);
        await waitForCanvasReady(other, '#slate canvas');
        await other.locator('button[title="Show on wall"]').click();
        await other.getByRole('button', { name: new RegExp(wallName) }).click();
        await expect(other.getByText(`LIVE on ${wallName}`)).toBeVisible({ timeout: 15_000 });
        await studio.waitForTimeout(GALLERY_GRACE_MS + 1_000);
        await ask(live);
        await expect(
            studio.getByText('No Gallery in the room. You go live directly').first()
        ).toBeVisible();
        await expect(studio.getByText(`Asking the room on ${wallName}`)).toHaveCount(0);
        await stopLive();
        await other.context().close();
    } finally {
        await studioContext.close();
        await galleryContext.close();
        await wallContext.close();
    }
});
