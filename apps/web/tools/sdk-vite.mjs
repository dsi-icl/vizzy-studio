// Run against the installed tarball under Node, like a consumer's Vite dev server.
import assert from 'node:assert/strict';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { chromium } from 'playwright';
import { createServer } from 'vite';
const root = process.argv[2];
const workspace = resolve(root, 'presentation');
await cp(resolve(import.meta.dirname, '../tests/fixtures/pulse'), workspace, { recursive: true });
await writeFile(resolve(root, 'index.html'), '<h1>Existing application</h1>');
await writeFile(
    resolve(root, 'vite.config.mjs'),
    `
import { vizzy } from '@vizzy/sdk/vite';
export default {plugins:[vizzy({root:'presentation',simulate:true})]};
`
);
const server = await createServer({
    root,
    base: '/studio/',
    server: { host: '127.0.0.1', port: 0 },
    optimizeDeps: { noDiscovery: true }
});
try {
    await server.listen();
    const url = server.resolvedUrls.local[0];
    assert.match(await (await fetch(url)).text(), /Existing application/);
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        await page.goto(url + '__vizzy');
        assert.equal(page.url(), url + '__vizzy/');
        const screen = page.locator('#wall iframe').first().contentFrame();
        await screen.getByText('Slide 1', { exact: true }).waitFor();
        await page.selectOption('#controllers', '2');
        const phones = page.locator('#controller iframe');
        await phones.nth(1).contentFrame().getByRole('button', { name: 'Vote' }).click();
        await phones.first().contentFrame().getByRole('button', { name: 'Vote' }).click();
        await screen.getByText('2', { exact: true }).waitFor();
        const path = resolve(workspace, 'project/screen.tsx');
        const original = await readFile(path, 'utf8');
        await writeFile(path, "import 'node:fs';\n" + original);
        await page
            .locator('#log')
            .filter({ hasText: 'Use relative imports or @vizzy/sdk' })
            .waitFor();
        await writeFile(path, original.replace('votes{report}', 'reloaded{report}'));
        await screen.getByText('reloaded', { exact: false }).waitFor();
        await screen.getByText('0', { exact: true }).waitFor();
        assert.equal(await page.locator('#controller iframe').count(), 2);
        console.log('PASS Vite host, base path, two controllers, compiler parity and hot reload');
    } finally {
        await browser.close();
    }
} finally {
    await server.close();
}
