import { expect, test, type Request } from 'playwright/test';

import { actorStorageState, readHarnessManifest, waitForCanvasReady } from '../support/harness';

// Decisions 100 and 107: a User who is a project viewer opens the editor to look at the slides,
// with every editing control gone and the server still refusing their changes; a User who owns
// the project edits it.

test('a project viewer opens the editor read-only, and the server still refuses their changes', async ({
    browser
}) => {
    const manifest = readHarnessManifest();
    const { privateProjectId } = manifest.fixtures;
    const viewerContext = await browser.newContext({
        baseURL: manifest.baseUrl,
        storageState: actorStorageState('user_viewer')
    });
    const editorContext = await browser.newContext({
        baseURL: manifest.baseUrl,
        storageState: actorStorageState('user_editor')
    });
    try {
        const viewer = await viewerContext.newPage();
        await viewer.goto(`/quarry/projects/${privateProjectId}`);
        await expect(
            viewer.getByRole('button', { name: /Open editor|Resume editing/ })
        ).toHaveCount(0);
        await viewer.getByRole('button', { name: 'View slides' }).click();
        await viewer.waitForURL(/\/quarry\/editor\/[^/]+\/[^/]+\/[^/?]+/, { timeout: 20_000 });
        await waitForCanvasReady(viewer, '#slate canvas');

        await expect(viewer.getByText('View only')).toBeVisible();
        await expect(viewer.getByRole('navigation', { name: 'Slides' })).toBeVisible();
        await expect(
            viewer.getByRole('navigation', { name: 'Project' }).getByRole('link', {
                name: 'Slides'
            })
        ).toBeVisible();
        // No control that changes the slides, saves, publishes or shows them on a wall.
        for (const name of [
            'Add slide',
            'Undo slide change',
            'Redo slide change',
            'Save version',
            'Publish…',
            'Show on wall'
        ])
            await expect(viewer.getByRole('button', { name })).toHaveCount(0);
        await expect(viewer.getByRole('toolbar', { name: 'Tools' })).toHaveCount(0);
        await expect(viewer.getByLabel('Editing mode')).toHaveCount(0);
        await expect(viewer.getByRole('link', { name: 'Source' })).toHaveCount(0);
        await expect(viewer.getByRole('complementary', { name: 'Inspector' })).toHaveCount(0);
        // They still move between slides: the list takes a click, though not a drag.
        const slides = viewer.getByRole('navigation', { name: 'Slides' });
        const second = slides.getByRole('button', { name: /^Slide 2: / });
        await expect(second).toBeEnabled();
        const first = viewer.url();
        await second.click();
        await expect(viewer).not.toHaveURL(first);

        // The owner's own request to open a working copy, replayed by the project viewer, is refused.
        const editor = await editorContext.newPage();
        // Opened from the overview, so the editor's route asks the server from the browser.
        await editor.goto(`/quarry/projects/${privateProjectId}`);
        const opening = editor.waitForRequest(
            (request: Request) =>
                request.method() === 'POST' &&
                request.url().includes('/_serverFn/') &&
                (request.postData() ?? '').includes(privateProjectId)
        );
        await editor.getByRole('button', { name: /^(Open editor|Resume editing)$/ }).click();
        const request = await opening;
        await waitForCanvasReady(editor, '#slate canvas');
        // The same platform role edits where the project role allows it.
        await expect(editor.getByRole('button', { name: 'Add slide' })).toBeVisible();
        await expect(editor.getByText('View only')).toHaveCount(0);
        // The replay carries the request's own headers and the project viewer's session, so only
        // the project role can refuse it.
        const headers = Object.fromEntries(
            Object.entries(await request.allHeaders()).filter(
                ([name]) => !['cookie', 'content-length'].includes(name) && !name.startsWith(':')
            )
        );
        const forced = await viewerContext.request.post(request.url(), {
            headers,
            data: request.postData() ?? ''
        });
        // A server function answers with its error in the body: refused, with no result.
        const answer = await forced.text();
        expect(answer).toContain('Access denied');
        expect(answer).not.toContain('"result"');
    } finally {
        await editorContext.close();
        await viewerContext.close();
    }
});
