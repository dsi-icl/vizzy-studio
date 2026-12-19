// Deterministic browser check for the shared Konva and DOM image controller.
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { chromium } from 'playwright';
import sharp from 'sharp';

const build = await Bun.build({
    entrypoints: [join(import.meta.dir, '../src/lib/imageTiles.ts')],
    target: 'browser',
    format: 'esm'
});
if (!build.success) throw new AggregateError(build.logs);
const script = await build.outputs[0].text();
const red = await sharp({ create: { width: 512, height: 512, channels: 4, background: '#ff0000' } })
    .webp({ lossless: true })
    .toBuffer();
const blue = await sharp({
    create: { width: 512, height: 512, channels: 4, background: '#0000ff' }
})
    .webp({ lossless: true })
    .toBuffer();
const transparent = await sharp({
    create: { width: 512, height: 512, channels: 4, background: '#00000000' }
})
    .webp({ lossless: true })
    .toBuffer();
const requests: Array<{ path: string; prefetch: boolean }> = [];
let release!: () => void;
const stalled = new Promise<void>((resolve) => {
    release = resolve;
});
const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === '/')
            return new Response(
                `<canvas></canvas><script type="module">
 import {ImageTileController} from './controller.js';
 const canvas=document.querySelector('canvas');
 const controller=new ImageTileController({assetId:'test',previewUrl:'preview.webp',width:4096,height:2048,tiles:{sourceId:'wall',tileSize:512,maxZoom:3}},canvas,frame=>{
 document.body.dataset.ready=String(!!frame?.ready);
 });
 window.pan=x=>controller.update({matrix:[1,0,0,1,-x,0],viewport:{x:0,y:0,width:900,height:800},pixelRatio:1});
 window.pan(0);
 </script>`,
                { headers: { 'content-type': 'text/html' } }
            );
        if (path === '/controller.js')
            return new Response(script, { headers: { 'content-type': 'text/javascript' } });
        if (path.startsWith('/api/image-tiles/')) {
            requests.push({ path, prefetch: request.headers.get('x-vizzy-tile') === 'prefetch' });
            if (path.endsWith('/1/1')) await stalled;
        }
        return new Response(
            path.includes('preview') ? blue : path.endsWith('/1/0') ? transparent : red,
            { headers: { 'content-type': 'image/webp', 'cache-control': 'no-store' } }
        );
    }
});
const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH
});
try {
    const page = await browser.newPage();
    page.on('pageerror', (error) => console.error(error.message));
    await page.goto(server.url.href);
    await page.waitForFunction(
        () => {
            const ctx = document.querySelector('canvas')!.getContext('2d')!;
            return (
                document.body.dataset.ready === 'false' &&
                ctx.getImageData(20, 20, 1, 1).data[0] === 255 &&
                ctx.getImageData(600, 600, 1, 1).data[2] === 255 &&
                ctx.getImageData(600, 20, 1, 1).data[3] === 0
            );
        },
        undefined,
        { timeout: 5000 }
    );
    console.log(
        'Detail painted over the preview while the final tile was held back, including correct alpha'
    );
    release();
    await page.waitForSelector('body[data-ready=true]');
    await page.waitForTimeout(270);
    const received = Promise.all(
        ['/2/0', '/2/1'].map((suffix) =>
            page.waitForResponse((r) => r.url().endsWith(suffix), { timeout: 3000 })
        )
    );
    await page.evaluate(() => {
        const pan = (window as unknown as { pan: (x: number) => void }).pan;
        pan(10);
        pan(20);
    });
    await Promise.all((await received).map((response) => response.finished()));

    const ahead = requests.filter((r) => r.prefetch);
    assert.equal(ahead.length, 2, JSON.stringify(requests));
    assert.ok(ahead.every((r) => r.path.includes('/3/2/')));
    await page.evaluate(() => (window as unknown as { pan: (x: number) => void }).pan(180));
    await page.waitForSelector('body[data-ready=true]');
    for (const tile of ahead) assert.equal(requests.filter((r) => r.path === tile.path).length, 1);
    console.log('Two leading tiles prefetched and reused on pan with no duplicate GET');
} finally {
    release();
    await browser.close();
    await server.stop(true);
}
