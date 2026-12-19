import { expect, test } from 'playwright/test';

import {
    actorStorageState,
    layerRow,
    readHarnessManifest,
    selectLayer,
    waitForCanvasReady,
    waitForFonts
} from '../support/harness';

test.use({ storageState: actorStorageState('user_editor') });

test.describe('editor workflow', () => {
    test('selects and moves a layer, marks the project dirty, and saves it', async ({ page }) => {
        const { fixtures } = readHarnessManifest();
        await page.goto(
            `/quarry/editor/${fixtures.editorProjectId}/${fixtures.editorCommitId}/${fixtures.editorSlideId}`
        );

        await expect(page.getByText('Loading slide...')).toBeHidden();
        await expect(await layerRow(page, 'Editable harness layer')).toBeVisible();
        await waitForFonts(page);
        await waitForCanvasReady(page, '#slate canvas');

        const { x: xPosition, y: yPosition } = await selectLayer(page, 'Editable harness layer');
        const readNumericValue = async (field: typeof xPosition) =>
            Number((await field.inputValue()).replaceAll(',', ''));
        const replaceNumericValue = async (field: typeof xPosition, value: number) => {
            await field.click();
            await field.press('ControlOrMeta+a');
            await field.pressSequentially(String(value));
            await field.press('Enter');
        };
        await expect(xPosition).not.toHaveValue('');
        await expect(yPosition).not.toHaveValue('');
        const initialX = await readNumericValue(xPosition);
        const initialY = await readNumericValue(yPosition);
        expect(Number.isFinite(initialX)).toBe(true);
        expect(Number.isFinite(initialY)).toBe(true);

        const nextX = initialX + 80;
        const nextY = initialY + 80;
        await replaceNumericValue(xPosition, nextX);
        await replaceNumericValue(yPosition, nextY);

        await expect(page.getByText('Shared draft saved · not a version yet')).toBeVisible();
        await expect.poll(() => readNumericValue(xPosition)).toBe(nextX);
        await expect.poll(() => readNumericValue(yPosition)).toBe(nextY);

        await page.getByRole('button', { name: 'Save version' }).click();
        await page.getByRole('dialog').getByRole('button', { name: 'Save version' }).click();
        await expect(page.getByText('Shared draft saved · not a version yet')).toBeHidden({
            timeout: 15_000
        });
    });
});
