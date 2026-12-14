import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { chromium } from 'playwright';
const source = resolve(import.meta.dir, '../../../packages/sdk');
const temp = await mkdtemp(resolve(tmpdir(), 'vizzy-sdk-test-'));
const sdk = resolve(temp, 'node_modules/@vizzy/sdk');
const browser = await chromium.launch();
try {
    execFileSync(process.execPath, ['pm', 'pack', '--filename', resolve(temp, 'sdk.tgz')], {
        cwd: source
    });
    await writeFile(
        resolve(temp, 'package.json'),
        JSON.stringify({ private: true, dependencies: { '@vizzy/sdk': 'file:./sdk.tgz' } })
    );
    execFileSync(process.execPath, ['install', '--ignore-scripts'], { cwd: temp });
    for (const simulate of [false, true]) {
        const child = Bun.spawn(
            [
                process.execPath,
                'playground.ts',
                simulate
                    ? resolve(import.meta.dir, '../tests/fixtures/pulse/project/screen.tsx')
                    : 'example/project/screen.tsx',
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
                await page
                    .frameLocator('#controller iframe')
                    .getByRole('button', { name: 'Vote' })
                    .click();
                await screen.getByText('1', { exact: true }).waitFor();
                await page.locator('#next').click();
                await screen.getByText('Slide 2', { exact: true }).waitFor();
                await page.getByText('Run Summary').click();
                await page.locator('#log').filter({ hasText: 'Summary {"votes":1}' }).waitFor();
                await page.locator('#reload').click();
                await screen.getByText('0', { exact: true }).waitFor();
            }
            if (!simulate) {
                await writeFile(
                    resolve(sdk, 'example/project/screen.tsx'),
                    "export default ()=>document.createTextNode('Updated')"
                );
                await screen.getByText('Updated').waitFor();
            }
            await page.selectOption('#layout', '3x2');
            await page.locator('#wall iframe').nth(5).waitFor();
            await page.selectOption('#layout', '2');
            await page.locator('#wall iframe').nth(3).waitFor();
            await page.selectOption('#layout', '16x4');
            await page.selectOption('#tile', '63');
            await page.locator('#wall iframe[title="Screen 64"]').waitFor();
            assert.equal(await page.locator('#wall iframe').count(), 1);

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
    await rm(temp, { recursive: true, force: true });
}
