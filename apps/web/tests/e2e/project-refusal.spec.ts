import { expect, test } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';

test.use({ storageState: actorStorageState('user_operator') });

test('a project the person may not open is refused with 404, the same as a missing one', async ({
    page
}) => {
    const { privateProjectId, privateCommitId, privateSlideId } = readHarnessManifest().fixtures;
    for (const path of [
        '/quarry/projects/' + privateProjectId,
        '/quarry/projects/000000000000000000000999',
        `/quarry/editor/${privateProjectId}/${privateCommitId}/${privateSlideId}`
    ]) {
        const response = await page.goto(path);
        expect(response?.status(), path).toBe(404);
        await expect(
            page.getByRole('heading', { name: 'You don’t have access to this project' })
        ).toBeVisible();
        await expect(page.getByRole('button', { name: 'Back to projects' })).toBeVisible();
        await expect(page.getByText('Something went wrong')).toHaveCount(0);
    }
});
