import { expect, test, type Browser, type Page } from 'playwright/test';

import {
    actorStorageState,
    installDeviceIdentity,
    readHarnessManifest,
    waitForCanvasReady,
    waitForWallBusReady,
    type HarnessManifest
} from '../support/harness';

// A signage wall is an operator's to give away (GAL-66, OPS-77): Studio's request waits in
// Operations → Signage, where an operator approves or declines it. The 30-minute expiry is
// covered by the bus.takeover unit tests.

const WALL = 'Test Ownership Wall';

async function context(
    browser: Browser,
    manifest: HarnessManifest,
    actor: 'user_operator' | 'user_editor'
) {
    return browser.newContext({
        baseURL: manifest.baseUrl,
        storageState: actorStorageState(actor),
        viewport: { width: 1440, height: 900 },
        locale: 'en-GB',
        timezoneId: 'Europe/London',
        reducedMotion: 'reduce'
    });
}

/** The operator's loop on the wall, enabled. Returns its Operations page. */
async function playLoopOnWall(operator: Page, wallId: string, name: string) {
    await operator.goto('/admin/signage');
    await operator.getByRole('button', { name: 'New loop' }).first().click();
    const dialog = operator.getByRole('dialog', { name: 'New loop' });
    await dialog.getByLabel('Name').fill(name);
    await expect(dialog.locator(`option[value="${wallId}"]`)).toBeAttached();
    await dialog.getByLabel('Wall').selectOption(wallId);
    await dialog.getByRole('button', { name: 'Create loop' }).click();
    await operator.waitForURL(/\/quarry\/signage\/[^/]+$/, { timeout: 20_000 });
    const id = new URL(operator.url()).pathname.split('/').pop()!;
    const page = `/admin/signage/${id}`;
    await operator.goto(page);
    await operator.getByRole('checkbox', { name: new RegExp(WALL) }).check();
    await operator.getByRole('switch').click();
    await operator.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(operator.getByRole('switch')).toBeChecked();
    await expect(operator.getByText('Saving…')).toHaveCount(0, { timeout: 10_000 });
    return page;
}

async function removeLoop(operator: Page, page: string) {
    await operator.goto(page);
    const playing = operator.getByRole('switch');
    if (await playing.isChecked()) {
        await playing.click();
        await operator.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(operator.getByRole('button', { name: 'Delete' })).toBeEnabled({
            timeout: 10_000
        });
    }
    await operator.getByRole('button', { name: 'Delete' }).click();
    await operator.getByRole('button', { name: 'Delete loop' }).click();
    await operator.waitForURL(/\/admin\/signage$/, { timeout: 10_000 });
}

async function askForWall(studio: Page) {
    await studio.locator('button[title="Show on wall"]').click();
    const wall = studio.getByRole('button', { name: new RegExp(WALL) });
    await wall.click();
    // No screen of the wall is connected: the picker asks for a second click.
    const waiting = studio.getByText(`Waiting for an operator to approve ${WALL}`);
    const offline = studio.getByText('Click again to bind while offline');
    await expect(waiting.or(offline)).toBeVisible({ timeout: 15_000 });
    if (await offline.isVisible()) await wall.click();
    await expect(waiting).toBeVisible({ timeout: 15_000 });
}

async function request(operator: Page) {
    await operator.goto('/admin/signage');
    const row = operator
        .getByRole('region', { name: 'Takeover requests' })
        .getByRole('listitem')
        .filter({ hasText: `Editor Test asks to take over ${WALL}` });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row).not.toContainText('@');
    return row;
}

test('an operator approves, then declines, Studio on a signage wall (GAL-66, OPS-77)', async ({
    browser
}) => {
    test.setTimeout(120_000);
    const manifest = readHarnessManifest();
    const { ownershipWallId, publicProjectId, publicCommitId, galleryAlternateSlideId } =
        manifest.fixtures;
    const operatorContext = await context(browser, manifest, 'user_operator');
    const studioContext = await context(browser, manifest, 'user_editor');
    // Studio shows itself live only while the wall has a screen connected.
    const wallContext = await browser.newContext({ baseURL: manifest.baseUrl });
    await installDeviceIdentity(wallContext, {
        kind: 'wall',
        device: manifest.devices.dev_wall_ownership,
        wallId: ownershipWallId
    });
    const operator = await operatorContext.newPage();
    let loop: string | null = null;
    try {
        const screen = await wallContext.newPage();
        await screen.goto(`/wall?w=${ownershipWallId}&c=0&r=0`);
        await waitForWallBusReady(screen);
        loop = await playLoopOnWall(operator, ownershipWallId, `Takeover loop ${Date.now()}`);

        const studio = await studioContext.newPage();
        await studio.goto(
            `/quarry/editor/${publicProjectId}/${publicCommitId}/${galleryAlternateSlideId}`
        );
        await waitForCanvasReady(studio, '#slate canvas');

        // Approve: Studio goes live.
        await askForWall(studio);
        let row = await request(operator);
        await row.getByRole('button', { name: 'Approve' }).click();
        await expect(operator.getByText('Approved. They are live.')).toBeVisible();
        await expect(studio.getByText(`LIVE on ${WALL}`)).toBeVisible({ timeout: 15_000 });
        await expect(studio.getByText('An operator approved. You are live.').first()).toBeVisible();

        // Studio stops; the loop has the wall again.
        await studio.getByRole('button', { name: 'Stop live' }).click();
        await studio.getByRole('alertdialog').getByRole('button', { name: 'Stop live' }).click();
        await expect(studio.getByText(`LIVE on ${WALL}`)).toBeHidden({ timeout: 15_000 });

        // Decline: the loop plays on and Studio says so.
        await askForWall(studio);
        row = await request(operator);
        await row.getByRole('button', { name: 'Decline' }).click();
        await expect(operator.getByText('Declined. The loop plays on.')).toBeVisible();
        await expect(
            studio.getByText('An operator declined. The loop keeps playing.').first()
        ).toBeVisible({ timeout: 15_000 });
        await expect(studio.getByText(`Not shown on ${WALL}`)).toBeVisible();
        await expect(studio.getByText(`LIVE on ${WALL}`)).toHaveCount(0);
        await expect(operator.getByRole('region', { name: 'Takeover requests' })).toHaveCount(0, {
            timeout: 15_000
        });
    } finally {
        await studioContext.close();
        await wallContext.close();
        // Leave the wall without signage for the specs that follow.
        if (loop)
            await removeLoop(operator, loop).catch((error) =>
                console.warn('Could not remove the takeover loop', error)
            );
        await operatorContext.close();
    }
});
