import { expect, test } from 'playwright/test';

import { openInteractionEditor } from '../support/editorStage';
import { actorStorageState } from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

// Finding 33: Source is another view of the same project, so coming back to Slides shows the
// slide at once instead of loading it again.
test('switching to Source and back keeps the slide loaded', async ({ page }) => {
    await openInteractionEditor(page);
    await page.evaluate(() => {
        const probe = { loads: 0, notices: 0 };
        (window as unknown as { __modeProbe: typeof probe }).__modeProbe = probe;
        (
            window as unknown as {
                __EDITOR_STORE__: {
                    subscribe: (
                        fn: (s: { loading: boolean }, p: { loading: boolean }) => void
                    ) => void;
                };
            }
        ).__EDITOR_STORE__.subscribe((s, p) => {
            if (s.loading && !p.loading) probe.loads++;
        });
        new MutationObserver(() => {
            if (document.body.innerText.includes('Loading slide')) probe.notices++;
        }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });

    const modes = page.getByRole('group', { name: 'Editing mode' });
    await modes.getByText('Source', { exact: true }).click();
    await expect(page).toHaveURL(/\/source/);
    await modes.getByText('Slides', { exact: true }).click();
    await expect(page).toHaveURL(/\/quarry\/editor\//);
    await expect(page.locator('#slate canvas').first()).toBeVisible();

    const probe = await page.evaluate(
        () => (window as unknown as { __modeProbe: { loads: number; notices: number } }).__modeProbe
    );
    expect(probe).toEqual({ loads: 0, notices: 0 });
});
