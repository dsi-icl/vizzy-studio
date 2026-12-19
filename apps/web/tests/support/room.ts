import { expect, type Page } from 'playwright/test';

// The room's Gallery, driven as people drive it: shared by the room-safety and stop specs.

export const PUBLIC_PROJECT = 'Harness Public Project';

type GalleryEngine = { unbindWall: (wallId: string) => void };

export async function openGallery(page: Page, wallId: string, enrolled = true) {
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
export async function clearWall(gallery: Page, wallId: string) {
    await gallery.evaluate((id) => {
        (window as unknown as { __GALLERY_ENGINE__: GalleryEngine }).__GALLERY_ENGINE__.unbindWall(
            id
        );
    }, wallId);
}

export async function showProject(
    gallery: Page,
    title: { hasText: string } | { hasNotText: string }
) {
    const card = gallery.locator('button[aria-haspopup="dialog"]').filter(title).first();
    await card.click();
    // A minimised presentation keeps its own Show on wall; use the opened card's.
    const content = await card.getAttribute('aria-controls');
    await gallery
        .locator(`[id="${content}"]`)
        .getByRole('button', { name: 'Show on wall' })
        .click();
}
