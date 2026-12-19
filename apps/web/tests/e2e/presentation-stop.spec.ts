import { expect, test, type Browser, type Page, type Request } from 'playwright/test';

import {
    actorStorageState,
    installDeviceIdentity,
    readHarnessManifest,
    waitForCanvasReady,
    waitForWallBusReady,
    type HarnessManifest
} from '../support/harness';
import { clearWall, openGallery, PUBLIC_PROJECT, showProject } from '../support/room';

// Decision 102: a presentation is the room's to give away. Takeovers still ask the room; an
// administrator may stop one from Studio, and operators and administrators may clear a wall from
// its page, each after a confirmation naming the wall and who presents, and each recorded.

type Actor = 'user_admin' | 'user_operator' | 'user_editor';

async function context(browser: Browser, manifest: HarnessManifest, actor?: Actor) {
    return browser.newContext({
        baseURL: manifest.baseUrl,
        viewport: { width: 1440, height: 900 },
        locale: 'en-GB',
        timezoneId: 'Europe/London',
        reducedMotion: 'reduce',
        ...(actor ? { storageState: actorStorageState(actor) } : {})
    });
}

/** Studio's Show on wall for one wall; a wall with no screen asks for a second click. */
async function pickWall(studio: Page, wallName: string) {
    await studio.locator('button[title="Show on wall"]').click();
    const wall = studio.getByRole('button', { name: new RegExp(wallName) });
    await wall.click();
    return wall;
}

/** The newest recorded stop of a wall, as Activity lists it to an administrator. */
async function latestStop(admin: Page) {
    await admin.goto('/admin/audit?resource=wall');
    await admin.getByLabel('Outcome').selectOption('success');
    const entry = admin
        .getByRole('listitem')
        .filter({ hasText: 'Wall Presentation Stopped' })
        .first();
    await expect(entry).toBeVisible({ timeout: 15_000 });
    await entry.getByText('View payload').click();
    return entry;
}

test('an administrator stops a Gallery presentation after naming it, then shows their own project (decision 102)', async ({
    browser
}) => {
    test.setTimeout(150_000);
    const manifest = readHarnessManifest();
    const { ownershipWallId, publicProjectId, publicCommitId, publicSlideId } = manifest.fixtures;
    const wallName = 'Test Ownership Wall';
    const screenContext = await context(browser, manifest);
    await installDeviceIdentity(screenContext, {
        kind: 'wall',
        device: manifest.devices.dev_wall_ownership,
        wallId: ownershipWallId
    });
    const galleryContext = await context(browser, manifest);
    await installDeviceIdentity(galleryContext, {
        kind: 'gallery',
        device: manifest.devices.dev_gallery_ownership,
        wallId: ownershipWallId
    });
    const editorContext = await context(browser, manifest, 'user_editor');
    const adminContext = await context(browser, manifest, 'user_admin');
    try {
        const screen = await screenContext.newPage();
        await screen.goto(`/wall?w=${ownershipWallId}&c=0&r=0`);
        await waitForWallBusReady(screen);
        const gallery = await galleryContext.newPage();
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
        const slide = `/quarry/editor/${publicProjectId}/${publicCommitId}/${publicSlideId}`;

        // An ordinary takeover still asks the room, and an editor is offered no stop.
        const editor = await editorContext.newPage();
        await editor.goto(slide);
        await waitForCanvasReady(editor, '#slate canvas');
        await editor.locator('button[title="Show on wall"]').click();
        await expect(editor.getByRole('button', { name: 'Stop the presentation…' })).toHaveCount(0);
        await editor.keyboard.press('Escape');
        await pickWall(editor, wallName);
        await expect(editor.getByText(`Asking the room on ${wallName}`)).toBeVisible({
            timeout: 15_000
        });
        const asked = gallery.getByRole('alertdialog', { name: 'Editor Test wants the wall' });
        await expect(asked).toBeVisible({ timeout: 15_000 });
        await editor.getByRole('button', { name: 'Cancel' }).click();
        await expect(asked).toBeHidden({ timeout: 15_000 });

        // The administrator stops it, after a confirmation that names the wall and the presenter.
        const admin = await adminContext.newPage();
        await admin.goto(slide);
        await waitForCanvasReady(admin, '#slate canvas');
        await admin.locator('button[title="Show on wall"]').click();
        await admin
            .getByRole('group', { name: wallName })
            .getByRole('button', { name: 'Stop the presentation…' })
            .click();
        const confirm = admin.getByRole('alertdialog', { name: 'Stop the presentation?' });
        await expect(confirm).toContainText(
            `The Gallery is presenting ${PUBLIC_PROJECT} on ${wallName}.`
        );
        await expect(confirm).toContainText('The room won’t be asked');
        const stopRequest = admin.waitForRequest(
            (request: Request) =>
                request.method() === 'POST' &&
                request.url().includes('/_serverFn/') &&
                (request.postData() ?? '').includes('studio')
        );
        await confirm.getByRole('button', { name: 'Stop the presentation' }).click();
        const stopped = await stopRequest;
        await expect(gallery.getByText('Presenting', { exact: true })).toHaveCount(0, {
            timeout: 15_000
        });
        // The room was not asked.
        await expect(gallery.getByRole('alertdialog')).toHaveCount(0);

        const offer = admin.getByRole('alertdialog', { name: `Show your project on ${wallName}?` });
        await offer.getByRole('button', { name: 'Show it' }).click();
        const offline = admin.getByText('Click again to bind while offline');
        const live = admin.getByText(`LIVE on ${wallName}`);
        await expect(live.or(offline)).toBeVisible({ timeout: 15_000 });
        await expect(live).toBeVisible({ timeout: 15_000 });

        // The server refuses Studio's stop to anyone but an administrator.
        for (const actor of ['user_editor', 'user_operator'] as const) {
            const other = await context(browser, manifest, actor);
            try {
                const response = await other.request.post(stopped.url(), {
                    headers: { 'content-type': stopped.headers()['content-type'] ?? '' },
                    data: stopped.postData() ?? ''
                });
                expect(response.ok()).toBe(false);
                if (actor === 'user_editor') expect(response.status()).toBe(403);
                else expect(await response.text()).toContain('Forbidden');
            } finally {
                await other.close();
            }
        }
        await expect(live).toBeVisible();

        const entry = await latestStop(await adminContext.newPage());
        await expect(entry).toContainText('admin@test.local');
        await expect(entry).toContainText('"via": "studio"');
        await expect(entry).toContainText('"presenter": "gallery"');
        await expect(entry).toContainText('"roomAsked": false');

        await admin.getByRole('button', { name: 'Stop live' }).click();
        await admin.getByRole('alertdialog').getByRole('button', { name: 'Stop live' }).click();
        await expect(live).toBeHidden({ timeout: 15_000 });
    } finally {
        await adminContext.close();
        await editorContext.close();
        await galleryContext.close();
        await screenContext.close();
    }
});

test('an operator clears a live presentation from the wall page, and Activity says whose it was (decision 102)', async ({
    browser
}) => {
    test.setTimeout(120_000);
    const manifest = readHarnessManifest();
    // The ownership wall starts empty and is left empty, so no later spec sees another wall's
    // seeded presentation cleared (Test Wall 1 keeps showing the public project).
    const {
        ownershipWallId: wallId,
        editorProjectId,
        editorCommitId,
        editorSlideId
    } = manifest.fixtures;
    const wallName = 'Test Ownership Wall';
    const screenContext = await context(browser, manifest);
    await installDeviceIdentity(screenContext, {
        kind: 'wall',
        device: manifest.devices.dev_wall_ownership,
        wallId
    });
    const editorContext = await context(browser, manifest, 'user_editor');
    const operatorContext = await context(browser, manifest, 'user_operator');
    const adminContext = await context(browser, manifest, 'user_admin');
    try {
        const screen = await screenContext.newPage();
        await screen.goto(`/wall?w=${wallId}&c=0&r=0`);
        await waitForWallBusReady(screen);

        // No Gallery is open on this empty wall, so the editor goes live directly.
        const editor = await editorContext.newPage();
        await editor.goto(`/quarry/editor/${editorProjectId}/${editorCommitId}/${editorSlideId}`);
        await waitForCanvasReady(editor, '#slate canvas');
        const wall = await pickWall(editor, wallName);
        const live = editor.getByText(`LIVE on ${wallName}`);
        const offline = editor.getByText('Click again to bind while offline');
        await expect(live.or(offline)).toBeVisible({ timeout: 15_000 });
        if (await offline.isVisible()) await wall.click();
        await expect(live).toBeVisible({ timeout: 15_000 });

        const operator = await operatorContext.newPage();
        await operator.goto(`/admin/walls/${wallId}`);
        await operator.getByRole('button', { name: `Actions for ${wallName}` }).click();
        await operator.getByRole('menuitem', { name: 'Clear what it shows' }).click();
        const confirm = operator.getByRole('alertdialog', {
            name: `Clear what ${wallName} shows?`
        });
        await expect(confirm).toContainText(
            new RegExp(`Editor Test is presenting .+ on ${wallName}\\.`)
        );
        await expect(confirm).toContainText('The room won’t be asked');
        await confirm.getByRole('button', { name: 'Clear wall' }).click();
        await expect(operator.getByText(`${wallName} shows nothing now`)).toBeVisible();
        await expect(live).toBeHidden({ timeout: 15_000 });

        const entry = await latestStop(await adminContext.newPage());
        await expect(entry).toContainText('operator@test.local');
        await expect(entry).toContainText('"via": "wall"');
        await expect(entry).toContainText('"presenter": "editor@test.local"');
        await expect(entry).toContainText('"presenterName": "Editor Test"');
    } finally {
        await adminContext.close();
        await operatorContext.close();
        await editorContext.close();
        await screenContext.close();
    }
});
