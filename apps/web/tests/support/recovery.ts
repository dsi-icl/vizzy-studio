import { readFileSync } from 'node:fs';

import { expect, type Browser } from 'playwright/test';

import { actorStorageState, sourceEditor } from './harness';

// One browser profile, two different project members. The disposable owner's
// logout must not consume the normal admin session used by other suites.
export async function checkRecovery(
    browser: Browser,
    baseURL: string,
    api: string,
    url: string,
    scope: string
) {
    const profile = await browser.newContext({
        baseURL,
        storageState: actorStorageState('recovery_owner')
    });
    try {
        const editor = await profile.newPage();
        await editor.goto('/quarry');
        await editor.evaluate(async (scope) => {
            await new Promise<void>((resolve, reject) => {
                const opening = indexedDB.open('vizzy-code-recovery', 2);
                opening.onupgradeneeded = () => {
                    const store = opening.result.createObjectStore('drafts', { keyPath: 'key' });
                    store.createIndex('scope', 'scope');
                    store.createIndex('expires', 'expires');
                    const updated = Date.now();
                    store.put({
                        v: 2,
                        key: 'owner-copy',
                        scope,
                        path: 'push-review.ts',
                        updated,
                        expires: updated + 604800000,
                        before: 'first',
                        local: 'owner private edit',
                        result: 'owner proposed result'
                    });
                };
                opening.onerror = () => reject(opening.error);
                opening.onsuccess = () => {
                    opening.result.close();
                    resolve();
                };
            });
        }, scope);
        const response = editor.waitForResponse((r) => r.url().endsWith('/recovery-key'));
        await editor.goto(url.replace('push-review.ts', 'elements/Recovery.tsx'));
        const issued = await response;
        expect(issued.status()).toBe(200);
        expect(issued.headers()['cache-control']).toContain('no-store');
        const copy = editor.getByRole('button', { name: 'Review local copy' });
        await expect(copy).toBeVisible();
        const checkRecord = async () =>
            editor.evaluate(
                () =>
                    new Promise<boolean>((resolve, reject) => {
                        const opening = indexedDB.open('vizzy-code-recovery');
                        opening.onsuccess = () => {
                            const db = opening.result;
                            const request = db.transaction('drafts').objectStore('drafts').getAll();
                            request.onsuccess = () => {
                                const row = request.result[0];
                                resolve(
                                    db.version === 3 &&
                                        request.result.length === 1 &&
                                        row.v === 3 &&
                                        row.iv.byteLength === 12 &&
                                        row.ciphertext.byteLength > 16 &&
                                        Object.keys(row).sort().join(',') ===
                                            'ciphertext,expires,generation,iv,key,scope,updated,v' &&
                                        !new TextDecoder()
                                            .decode(row.ciphertext)
                                            .includes('owner private edit')
                                );
                                db.close();
                            };
                            request.onerror = () => reject(request.error);
                        };
                    })
            );
        expect(await checkRecord()).toBe(true);
        const frame = editor.locator('iframe[title="element/Recovery"]');
        await expect(frame).toHaveAttribute('sandbox', 'allow-scripts', { timeout: 20000 });
        const program = frame.contentFrame().getByText('Recovery preview');
        await expect(program).toBeVisible();
        expect(
            await program.evaluate(
                async (_el, endpoint) => {
                    let storage = false,
                        parentAccess = false,
                        network = false;
                    try {
                        storage = await new Promise<boolean>((resolve) => {
                            const request = indexedDB.open('vizzy-code-recovery');
                            request.onupgradeneeded = () => request.transaction?.abort();
                            request.onsuccess = () => {
                                resolve(true);
                                request.result.close();
                            };
                            request.onerror = () => resolve(false);
                        });
                    } catch {}
                    try {
                        parentAccess = !!window.parent.document;
                    } catch {}
                    try {
                        await fetch(endpoint, { method: 'POST' });
                        network = true;
                    } catch {}
                    return { origin: window.origin, storage, parentAccess, network };
                },
                baseURL + api + 'recovery-key'
            )
        ).toEqual({ origin: 'null', storage: false, parentAccess: false, network: false });
        const attempt = await editor.request.post(api + 'recovery-key', {
            headers: {
                origin: 'null',
                'x-vizzy-workspace': '1',
                'x-vizzy-scope': scope,
                'sec-fetch-site': 'cross-site',
                'sec-fetch-dest': 'empty'
            }
        });
        expect(attempt.status()).toBe(403);
        await copy.click();
        await editor.getByRole('button', { name: 'Resolve conflict' }).click();
        await expect(editor.getByLabel('Combined result')).toHaveValue('owner proposed result');
        const logout = await profile.newPage();
        await logout.goto('/quarry');
        await logout.getByRole('button', { name: /^Account: / }).click();
        await logout.getByRole('menuitem', { name: 'Sign out' }).click();
        const confirmSignOut = logout.getByRole('alertdialog', { name: 'Sign out?' });
        await expect(confirmSignOut).toContainText('admin@test.local');
        await confirmSignOut.getByRole('button', { name: 'Sign out', exact: true }).click();
        await expect(editor.getByText('Code editor locked')).toBeVisible();
        await expect(editor.getByLabel('Combined result')).toHaveCount(0);
        await logout.close();

        // Switch the harness login only, retaining all browser-side storage.
        async function login(as: 'user_editor' | 'user_admin') {
            const fixture = JSON.parse(readFileSync(actorStorageState(as), 'utf8'));
            await profile.clearCookies();
            await profile.addCookies(fixture.cookies);
            const key = editor.waitForResponse((r) => r.url().endsWith('/recovery-key'));
            await editor.goto(url);
            expect((await key).status()).toBe(200);
        }
        await login('user_editor');
        await expect(sourceEditor(editor)).toContainText('first');
        expect(
            await editor.evaluate(
                async ({ api, scope }) =>
                    (
                        await fetch(api + 'recovery-key', {
                            method: 'POST',
                            headers: { 'x-vizzy-workspace': '1', 'x-vizzy-scope': scope }
                        })
                    ).status,
                { api, scope }
            )
        ).toBe(403);
        await expect(copy).toHaveCount(0);
        expect(await checkRecord()).toBe(true);
        await login('user_admin');
        await copy.click();
        await editor.getByRole('button', { name: 'Resolve conflict' }).click();
        await expect(editor.getByLabel('Combined result')).toHaveValue('owner proposed result');
        // A denied renewal (revocation while open) must clear the result immediately.
        await editor.route('**/recovery-key', (route) => route.fulfill({ status: 403 }));
        await editor.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(editor.getByText('Code editor locked')).toBeVisible();
        await expect(editor.getByLabel('Combined result')).toHaveCount(0);
        await editor.unroute('**/recovery-key');
        await editor.route('**/recovery-key', (route) => route.fulfill({ status: 503 }));
        await editor.goto(url);
        await expect(editor.getByText(/Encrypted recovery unavailable/)).toBeVisible();
        await expect(copy).toHaveCount(0);
        expect(await checkRecord()).toBe(true);
    } finally {
        await profile.close();
    }
}
