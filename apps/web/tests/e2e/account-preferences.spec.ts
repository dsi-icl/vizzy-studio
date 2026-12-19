import { actorStorageState, readHarnessManifest } from '../support/harness';
import { expect, test, type Browser, type Page } from '../support/test';

// Decision 105: the theme and panel sizes are stored on the account and follow the person to
// another machine; panel sizes are kept per window size class.
const laptop = { width: 1440, height: 900 };
const monitor = { width: 1920, height: 1080 };

async function open(browser: Browser, viewport: typeof laptop) {
    const context = await browser.newContext({
        storageState: actorStorageState('user_preferences'),
        viewport
    });
    const page = await context.newPage();
    const { editorProjectId, editorCommitId, editorSlideId } = readHarnessManifest().fixtures;
    await page.goto(
        `/quarry/editor/${editorProjectId}/${editorCommitId}/${editorSlideId}?mode=slides`
    );
    await expect(page.getByRole('complementary', { name: 'Slides' })).toBeVisible({
        timeout: 30_000
    });
    // The editor is live (hydrated and connected) before anything is measured or moved.
    await expect
        .poll(
            () =>
                page.evaluate(
                    () =>
                        (window as Window & { __EDITOR_ENGINE__?: { connectionStatus: string } })
                            .__EDITOR_ENGINE__?.connectionStatus ?? null
                ),
            { timeout: 30_000 }
        )
        .toBe('connected');
    return page;
}

const leftWidth = async (page: Page) =>
    Math.round((await page.getByRole('complementary', { name: 'Slides' }).boundingBox())!.width);

/** The server renders the default size; the remembered one applies once the page hydrates. */
const expectWidth = (page: Page, width: number) =>
    expect.poll(async () => Math.abs((await leftWidth(page)) - width)).toBeLessThanOrEqual(2);

/** Waits until the account has stored a change whose request carries `marker`. */
const stored = (page: Page, marker: string) =>
    page.waitForResponse(
        (response) =>
            response.request().method() === 'POST' &&
            (response.request().postData() ?? '').includes(marker) &&
            response.ok()
    );

/** Moves the left panel's divider with the keyboard, as a person would. */
async function resize(page: Page, key: 'ArrowRight' | 'ArrowLeft') {
    const saved = stored(page, 'studio-left');
    await page.getByRole('separator', { name: 'Resize left panel' }).focus();
    await page.keyboard.press(key, { delay: 20 });
    await page.keyboard.press(key, { delay: 20 });
    await page.keyboard.press(key, { delay: 20 });
    await saved;
}

test('the theme and panel sizes follow the person to another browser', async ({ browser }) => {
    test.setTimeout(150_000);
    const first = await open(browser, laptop);
    const initial = await leftWidth(first);
    await expect(first.locator('html')).not.toHaveClass(/\bdark\b/);

    const dark = stored(first, 'dark');
    await first.getByRole('button', { name: 'Theme' }).click();
    await first.getByRole('menuitemradio', { name: 'Dark' }).click();
    await dark;
    await expect(first.locator('html')).toHaveClass(/\bdark\b/);
    await resize(first, 'ArrowRight');
    const chosen = await leftWidth(first);
    expect(chosen).toBeGreaterThan(initial + 10);
    await first.context().close();

    // Another browser, signed in as the same person: same theme, same panel size.
    const again = await open(browser, laptop);
    await expect(again.locator('html')).toHaveClass(/\bdark\b/);
    await expectWidth(again, chosen);
    await again.context().close();

    // A large monitor is another size class: it starts from the default and keeps its own size.
    const large = await open(browser, monitor);
    await expect(large.locator('html')).toHaveClass(/\bdark\b/);
    await expectWidth(large, initial);
    await resize(large, 'ArrowLeft');
    const narrower = await leftWidth(large);
    expect(narrower).toBeLessThan(initial - 10);
    await large.context().close();

    const largeAgain = await open(browser, monitor);
    await expectWidth(largeAgain, narrower);
    await largeAgain.context().close();
    const laptopAgain = await open(browser, laptop);
    await expectWidth(laptopAgain, chosen);
    await laptopAgain.context().close();

    // The preferences are this person's own: another account keeps its default theme.
    const other = await browser.newContext({
        storageState: actorStorageState('user_admin'),
        viewport: laptop
    });
    const page = await other.newPage();
    await page.goto('/quarry');
    await expect(page.getByRole('button', { name: 'Theme' })).toBeVisible();
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
    await other.close();
});
