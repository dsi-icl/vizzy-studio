import { expect, test, type Page } from 'playwright/test';

import { actorStorageState } from '../support/harness';

const SEND_CODE = '**/api/auth/email-otp/send-verification-otp';
const CHECK_CODE = '**/api/auth/sign-in/email-otp';

async function refuseOrigin(page: Page, url: string) {
    await page.route(url, (route) =>
        route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'INVALID_ORIGIN', message: 'Invalid origin' })
        })
    );
}

async function requestCode(page: Page, email: string) {
    await page.goto('/login');
    const field = page.getByRole('textbox', { name: 'Email' });
    await expect(field).toBeEditable();
    await field.fill(email);
    await page.getByRole('button', { name: 'Send a sign-in code' }).click();
}

test.describe('sign-in', () => {
    test('the first screen sends the code and the code field takes a pasted code', async ({
        page
    }) => {
        await page.route(SEND_CODE, (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: '{"success":true}'
            })
        );
        let checked: unknown = null;
        await page.route(CHECK_CODE, async (route) => {
            checked = route.request().postDataJSON();
            await route.fulfill({
                status: 401,
                contentType: 'application/json',
                body: JSON.stringify({ code: 'INVALID_OTP', message: 'Invalid OTP' })
            });
        });

        await requestCode(page, 'flow-check@example.test');
        const code = page.getByRole('textbox', { name: 'Sign-in code' });
        await expect(code).toBeVisible();
        await expect(page.getByRole('button', { name: 'Send a new code' })).toBeVisible();

        // As paste and one-time-code autofill do: the whole code arrives as inserted text.
        await code.focus();
        await page.keyboard.insertText('123456');
        await expect
            .poll(() => checked)
            .toEqual({ email: 'flow-check@example.test', otp: '123456' });
        await expect(page.getByText('That code is wrong or has expired.')).toBeVisible();
        await expect(page.getByText('Invalid OTP')).toHaveCount(0);
    });

    test('a refused origin reads in plain words when sending a code', async ({ page }) => {
        await refuseOrigin(page, SEND_CODE);
        await requestCode(page, 'flow-check@example.test');
        await expect(page.getByText("We couldn't send a code. Try again.")).toBeVisible();
        await expect(page.getByText('Invalid origin')).toHaveCount(0);
    });
});

test.describe('sign-out', () => {
    test.use({ storageState: actorStorageState('user_editor') });

    test('a refused sign-out keeps the person signed in and says so', async ({ page }) => {
        await refuseOrigin(page, '**/api/auth/sign-out');
        await page.goto('/quarry');
        const account = page.getByRole('button', { name: /^Account: / });
        await account.click();
        await page.getByRole('menuitem', { name: 'Sign out' }).click();
        await page
            .getByRole('alertdialog', { name: 'Sign out?' })
            .getByRole('button', { name: 'Sign out', exact: true })
            .click();

        await expect(page.getByText("We couldn't sign you out. Try again.")).toBeVisible();
        await expect(account).toBeVisible();
        await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
    });
});
