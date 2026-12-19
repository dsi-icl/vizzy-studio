import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium } from 'playwright';
import { build, preview } from 'vite';

const root = import.meta.dirname;
const outDir = await mkdtemp(join(tmpdir(), 'vizzy-map-'));
const config = {
    root,
    configFile: false,
    logLevel: 'warn',
    build: { outDir, emptyOutDir: true, rolldownOptions: { input: join(root, 'wall-map.html') } }
};
let server, browser;
try {
    await build(config);
    server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
    browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH,
        args: ['--enable-unsafe-swiftshader']
    });
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    page.on('pageerror', (error) => console.error(error.message));
    page.on('console', (msg) => {
        if (msg.type() === 'error') console.error(msg.text());
    });
    await page.goto(server.resolvedUrls.local[0] + 'wall-map.html');
    await page.waitForFunction(() => window.result);
    const { lit, mismatch } = await page.evaluate(() => window.result);
    console.log({ lit, mismatch });
    assert.ok(lit > 4000, 'Expected a rendered line crossing both screens');
    assert.ok(mismatch < 200, 'Cropped map diverged from full frame');
} finally {
    await browser?.close();
    await server?.close();
    await rm(outDir, { recursive: true, force: true });
}
