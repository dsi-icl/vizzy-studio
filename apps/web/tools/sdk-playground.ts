import { strict as assert } from 'node:assert';
import { resolve } from 'node:path';

import { chromium } from 'playwright';
const sdk = resolve(import.meta.dir, '../../../packages/sdk');
const browser = await chromium.launch();
try {
    for (const simulate of [false, true]) {
        const child = Bun.spawn(
            [
                process.execPath,
                'playground.ts',
                simulate ? 'pulse/project/screen.tsx' : 'example/project/screen.tsx',
                ...(simulate ? ['--simulate'] : [])
            ],
            { cwd: sdk, stdout: 'pipe', stderr: 'inherit' }
        );
        const page = await browser.newPage();
        page.setDefaultTimeout(8000);
        try {
            const text = new TextDecoder().decode((await child.stdout.getReader().read()).value);
            const url = text.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
            assert(url);
            await page.goto(url);
            const screen = page.locator('#wall iframe').first().contentFrame();
            await screen.getByText(simulate ? 'Slide 1' : '42', { exact: true }).waitFor();
            if (simulate) {
                await page.locator('#send').click();
                await screen.getByText('1', { exact: true }).waitFor();
                await page.locator('#next').click();
                await screen.getByText('Slide 2', { exact: true }).waitFor();
                await page.getByText('Run Summary').click();
                await page.locator('#log').filter({ hasText: 'Summary {"votes":1}' }).waitFor();
                await page.locator('#reload').click();
                await screen.getByText('0', { exact: true }).waitFor();
            }
            await page.selectOption('#layout', '2');
            await page.locator('#wall iframe').nth(3).waitFor();
            console.log('PASS', simulate ? 'simulation' : 'mocks');
        } catch (e) {
            console.error(await page.locator('#log').textContent());
            throw e;
        } finally {
            await page.close();
            child.kill();
            await child.exited;
        }
    }
} finally {
    await browser.close();
}
