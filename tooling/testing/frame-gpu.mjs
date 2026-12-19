// Exercise the actual opaque workspace host and verify compositor output independently of API success.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

import { chromium } from 'playwright';
import sharp from 'sharp';

const host = readFileSync(new URL('../../apps/web/public/workspace-host.html', import.meta.url));
const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/workspace-host.html' ? host : '<!doctype html><body style="margin:0">');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port;
const draw = async () => {
    const status = { secure: isSecureContext, origin: window.origin, gpu: !!navigator.gpu };
    try {
        const adapter = await navigator.gpu?.requestAdapter();
        if (!adapter) throw Error('No adapter');
        status.adapter = adapter.info?.description;
        const device = await adapter.requestDevice();
        const canvas = document.body.appendChild(document.createElement('canvas'));
        canvas.width = canvas.height = 128;
        const ctx = canvas.getContext('webgpu');
        ctx.configure({
            device,
            format: navigator.gpu.getPreferredCanvasFormat(),
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
        });
        const texture = ctx.getCurrentTexture();
        const buffer = device.createBuffer({
            size: 256,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
        });
        const encoder = device.createCommandEncoder();
        encoder
            .beginRenderPass({
                colorAttachments: [
                    {
                        view: texture.createView(),
                        loadOp: 'clear',
                        storeOp: 'store',
                        clearValue: [0, 1, 0, 1]
                    }
                ]
            })
            .end();
        encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: 256 }, [1, 1]);
        device.queue.submit([encoder.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        status.readback = [...new Uint8Array(buffer.getMappedRange(), 0, 4)];
        buffer.unmap();
        await device.queue.onSubmittedWorkDone();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        status.submitted = true;
    } catch (e) {
        status.error = String(e);
    }
    document.title = JSON.stringify(status);
};
let browser;
try {
    browser = await chromium.launch(
        process.platform === 'win32'
            ? { channel: 'msedge' }
            : {
                  args: [
                      '--enable-unsafe-webgpu',
                      '--use-angle=swiftshader',
                      '--enable-features=Vulkan',
                      '--disable-vulkan-surface'
                  ]
              }
    );
    console.log(browser.version());
    for (const mode of ['direct', 'iframe', 'workspace', 'nested-workspace']) {
        const page = await browser.newPage({ viewport: { width: 160, height: 160 } });
        await page.goto(url);
        const add = async (parent, workspace) => {
            const el = await parent.evaluateHandle((workspace) => {
                const frame = document.createElement('iframe');
                frame.style = 'width:154px;height:154px;border:0';
                if (workspace) frame.sandbox = 'allow-scripts';
                frame.src = workspace ? '/workspace-host.html' : '/';
                return new Promise((resolve) => {
                    frame.onload = () => resolve(frame);
                    document.body.append(frame);
                });
            }, workspace);
            return el.asElement().contentFrame();
        };
        const parent =
            mode === 'nested-workspace' ? await add(page.mainFrame(), false) : page.mainFrame();
        const workspace = mode.endsWith('workspace');
        const frame = mode === 'direct' ? parent : await add(parent, workspace);
        if (workspace)
            await parent.evaluate(
                (code) => {
                    const channel = new MessageChannel();
                    window.frames[0].postMessage({ code, context: {} }, '*', [channel.port2]);
                },
                '(' + draw.toString() + ')()'
            );
        else await frame.evaluate(draw);
        await frame.waitForFunction(() => document.title.length > 0, null, { timeout: 15000 });
        const status = JSON.parse(await frame.title());
        const [red, green, blue] = await sharp(await page.screenshot())
            .extract({ top: 64, left: 64, width: 1, height: 1 })
            .raw()
            .toBuffer();
        const painted = red < 10 && green > 245 && blue < 10;
        console.log(mode, { ...status, painted, rgb: [red, green, blue] });
        if (!painted || !status.submitted || status.readback?.join(',') !== '0,255,0,255')
            process.exitCode = 1;
        await page.close();
    }
} finally {
    await browser?.close();
    server.close();
}
