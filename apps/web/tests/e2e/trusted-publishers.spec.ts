import { expect, test, type Request } from 'playwright/test';

import { actorStorageState } from '../support/harness';

// Decision 97: operators grant and revoke trusted publisher from Operations; People stays
// administrators only, and editors reach neither.
test.describe('Trusted publishers in Operations', () => {
    test.use({ storageState: actorStorageState('user_operator') });

    test('an operator finds a person, grants and then revokes the grant', async ({
        page,
        browser
    }) => {
        // The search's server call, replayed below as people who may not search.
        const searches: Request[] = [];
        page.on('request', (r) => {
            if (
                r.method() === 'GET' &&
                r.url().includes('/_serverFn/') &&
                decodeURIComponent(r.url()).includes('viewer@test.local')
            )
                searches.push(r);
        });
        await page.goto('/admin');
        const rail = page.getByRole('navigation', { name: 'Operations' });
        await expect(rail.getByRole('link', { name: 'People' })).toHaveCount(0);
        await rail.getByRole('link', { name: 'Content' }).click();
        await rail.getByRole('link', { name: 'Trusted publishers' }).click();
        await expect(
            page.getByRole('heading', { name: 'Trusted publishers', exact: true })
        ).toBeVisible();

        const find = async () => {
            await page
                .getByRole('textbox', { name: 'Find a person by name or email' })
                .fill('viewer@test.local');
            await page.getByRole('button', { name: 'Find', exact: true }).click();
            return page.getByRole('list', { name: 'People found' }).getByRole('listitem', {
                name: 'Viewer Test'
            });
        };
        let person = await find();
        await expect(person).toContainText('Not a trusted publisher');
        try {
            await person
                .getByRole('button', { name: 'Make Viewer Test a trusted publisher' })
                .click();
            await expect(page.getByText('Viewer Test is a trusted publisher')).toBeVisible();
            // Stored: a fresh load and search still shows the grant.
            await page.reload();
            person = await find();
            await expect(person).toContainText('Trusted publisher');
            await expect(person).not.toContainText('Not a trusted publisher');

            await person.getByRole('button', { name: 'Revoke Viewer Test’s grant' }).click();
            await expect(
                page.getByText('Viewer Test is no longer a trusted publisher')
            ).toBeVisible();
            await page.reload();
            person = await find();
            await expect(person).toContainText('Not a trusted publisher');
        } finally {
            // Leave the harness viewer as it was if an assertion failed after the grant.
            await page.reload();
            const left = await find();
            const revoke = left.getByRole('button', { name: 'Revoke Viewer Test’s grant' });
            if (await revoke.isVisible()) await revoke.click();
        }

        // The search is the operators' and administrators' only.
        expect(searches.length).toBeGreaterThan(0);
        const search = searches[0]!;
        for (const actor of ['user_editor', 'user_viewer'] as const) {
            const context = await browser.newContext({ storageState: actorStorageState(actor) });
            const headers = Object.fromEntries(
                Object.entries(await search.allHeaders()).filter(
                    ([name]) =>
                        !['cookie', 'content-length'].includes(name) && !name.startsWith(':')
                )
            );
            const response = await context.request.get(search.url(), { headers });
            expect(response.status(), actor).toBe(403);
            expect(await response.text()).not.toContain('viewer@test.local');
            await context.close();
        }
    });
});

test.describe('Trusted publishers for an editor', () => {
    test.use({ storageState: actorStorageState('user_editor') });

    test('an editor has no entry and the page refuses them', async ({ page }) => {
        await page.goto('/quarry');
        await expect(page.getByRole('link', { name: 'Trusted publishers' })).toHaveCount(0);
        await expect(page.getByRole('navigation', { name: 'Operations' })).toHaveCount(0);
        await page.goto('/admin/publishers');
        await expect(page).toHaveURL(/\/quarry(\?|$|\/)/);
        await expect(page.getByRole('heading', { name: 'Trusted publishers' })).toHaveCount(0);
    });
});
