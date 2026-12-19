/// <reference types="bun" />
import assert from 'node:assert/strict';

import { chromium } from 'playwright';
const html = await Bun.file(import.meta.dir + '/../public/workspace-host.html').text();
const browser = await chromium.launch(
    process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
);
try {
    const page = await browser.newPage();
    await page.route('http://localhost/**', (r) =>
        r.fulfill({
            body: r.request().url().endsWith('workspace-host.html')
                ? html
                : '<html><body></body></html>',
            contentType: 'text/html'
        })
    );
    await page.goto('http://localhost/');
    const pixels = await page.evaluate(async () => {
        const frame = document.createElement('iframe');
        frame.sandbox.add('allow-scripts');
        frame.width = '300';
        frame.height = '120';
        frame.src = '/workspace-host.html';
        await new Promise<void>((resolve) => {
            frame.onload = () => resolve();
            document.body.append(frame);
        });
        const launch = new MessageChannel();
        const code = `
    document.body.style.background='black';
    function box(x,color){
        const c=document.createElement('canvas');
        c.width=c.height=40;
        c.style.cssText='position:absolute;left:'+x+'px;top:0';
        const ctx=c.getContext('2d');
        ctx.fillStyle=color;ctx.fillRect(0,0,40,40);
        document.body.append(c);
    }
    box(0,'red');box(25,'blue');
    const text=document.createElement('div');
    text.textContent='Captured';
    text.style.cssText='position:absolute;top:55px;color:white;font-size:20px';
    document.body.append(text);
    vizzyPort.postMessage('ready');
    `;
        const result = new Promise<number[][]>((resolve, reject) => {
            setTimeout(() => reject(Error('Capture timeout')), 5000);
            launch.port1.onmessage = () => {
                const capture = new MessageChannel();
                capture.port1.onmessage = ({ data }) => {
                    if (!(data instanceof ImageBitmap)) return reject(Error('No capture'));
                    const c = document.createElement('canvas');
                    const ctx = c.getContext('2d')!;
                    ctx.drawImage(data, 0, 0);
                    const read = (x: number) => Array.from(ctx.getImageData(x, 5, 1, 1).data);
                    const text = ctx
                        .getImageData(0, 55, 120, 35)
                        .data.some((v, i) => i % 4 === 0 && v > 80);
                    resolve([read(4), read(28), read(60), [Number(text)]]);
                    data.close();
                };
                frame.contentWindow!.postMessage('capture-background', '*', [capture.port2]);
            };
        });
        frame.contentWindow!.postMessage({ code, stillPreview: true, context: {} }, '*', [
            launch.port2
        ]);
        return result;
    });
    assert.deepEqual(pixels, [[255, 0, 0, 255], [0, 0, 255, 255], [0, 0, 255, 255], [1]]);
    console.log('PASS sandbox still, overlapping canvases and HTML text');
} finally {
    await browser.close();
}
