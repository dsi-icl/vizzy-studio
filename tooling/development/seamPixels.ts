import assert from 'node:assert/strict';

import { chromium } from 'playwright';
import sharp from 'sharp';

// Four browser processes, one timestamp. Compare joins to a full-stage
// render, then deliberately delay one panel to prove the test detects skew.
export async function seamPixels(code: string, files: Map<string, Blob>, timeline: string) {
    const browsers = [];
    const width = 320,
        height = 180;
    try {
        for (let i = 0; i < 4; i++) browsers.push(await chromium.launch());
        const panels = await Promise.all(
            browsers.map((b) => b.newPage({ viewport: { width, height } }))
        );
        const reference = await browsers[0].newPage({
            viewport: { width: 2 * width, height: 2 * height }
        });
        const pages = [...panels, reference];
        await Promise.all(
            pages.map(async (page, i) => {
                await page.evaluate((i) => {
                    const whole = i === 4;
                    Object.assign(window, {
                        vizzyContext: {
                            col: whole ? 0 : i % 2,
                            row: whole ? 0 : Math.floor(i / 2),
                            layout: {
                                screenWidth: whole ? 3840 : 1920,
                                screenHeight: whole ? 2160 : 1080
                            }
                        }
                    });
                    Date.now = () => 1000;
                }, i);
                await page.addScriptTag({ content: code });
            })
        );
        async function render(time: number, skew = 0) {
            return Promise.all(
                pages.map(async (page, i) => {
                    await page.evaluate(
                        async (epoch) => {
                            Date.now = () => epoch;
                            await new Promise<void>((resolve) =>
                                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
                            );
                        },
                        time + (i === 3 ? skew : 0)
                    );
                    return sharp(await page.screenshot())
                        .removeAlpha()
                        .raw()
                        .toBuffer();
                })
            );
        }
        function error(frames: Buffer[]) {
            let diff = 0,
                count = 0;
            for (let y = 0; y < 2 * height; y++)
                for (let x = 0; x < 2 * width; x++) {
                    if (Math.abs(x - width) > 3 && Math.abs(y - height) > 3) continue;
                    const panel = frames[Number(x >= width) + 2 * Number(y >= height)];
                    for (let c = 0; c < 3; c++) {
                        const a = panel[((y % height) * width + (x % width)) * 3 + c];
                        const b = frames[4][(y * width * 2 + x) * 3 + c];
                        diff += Math.abs(a - b);
                        count++;
                    }
                }
            return diff / count;
        }
        for (const time of [0, 1250, 3999, 4000]) {
            const diff = error(await render(time));
            console.log('Seam mean absolute RGB error', time, diff);
            assert(diff < 2, 'Aligned panel mismatch');
        }
        const delayed = error(await render(1250, 500));
        console.log('Delayed quadrant error', delayed);
        assert(delayed > 3, 'Failed to detect a delayed quadrant');
        for (const ext of ['gif', 'apng', 'webm']) {
            const file = [...files].find(
                ([path]) => path.startsWith('assets/dev-seam-') && path.endsWith('.' + ext)
            )?.[1];
            assert(file);
            const bytes = Buffer.from(await file.arrayBuffer()).toString('base64');
            const frames = await Promise.all(
                pages.map(async (page, i) => {
                    await page.route('http://localhost/seams', (r) =>
                        r.fulfill({ contentType: 'text/html', body: '<html></html>' })
                    );
                    await page.goto('http://localhost/seams');
                    await page.evaluate(
                        async ({ i, bytes, timeline, ext }) => {
                            const canvas = document.createElement('canvas');
                            canvas.width = innerWidth;
                            canvas.height = innerHeight;
                            document.body.style.margin = '0';
                            document.body.append(canvas);
                            const ctx = canvas.getContext('2d')!;
                            const paint = (frame: CanvasImageSource) =>
                                ctx.drawImage(
                                    frame,
                                    i === 4 ? 0 : -(i % 2) * 320,
                                    i === 4 ? 0 : -Math.floor(i / 2) * 180,
                                    640,
                                    360
                                );
                            if (ext === 'webm') {
                                const video = document.createElement('video');
                                video.muted = true;
                                await new Promise<void>((resolve, reject) => {
                                    video.onerror = () =>
                                        reject(Error('Unable to decode seed video'));
                                    video.onloadeddata = () => {
                                        video.currentTime = 0.75;
                                    };
                                    video.onseeked = () => resolve();
                                    video.src = 'data:video/webm;base64,' + bytes;
                                });
                                paint(video);
                            } else {
                                const mod = await import(
                                    URL.createObjectURL(
                                        new Blob([timeline], { type: 'text/javascript' })
                                    )
                                );
                                const raw = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
                                const seq = await mod.decodeSequence(
                                    raw.buffer,
                                    ext === 'gif' ? 'image/gif' : 'image/png',
                                    new AbortController().signal
                                );
                                paint(seq.frames[mod.frameAt(seq.ends, 2350, seq.repeats)]);
                                seq.close();
                            }
                            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
                            if (!data.some((v, j) => j % 4 === 0 && v !== data[0]))
                                throw Error('Empty media frame');
                        },
                        { i, bytes, timeline, ext }
                    );
                    return sharp(await page.screenshot())
                        .removeAlpha()
                        .raw()
                        .toBuffer();
                })
            );
            console.log(ext, 'seam error', error(frames));
            assert(error(frames) < 2, ext + ' frame mismatch');
        }
    } finally {
        await Promise.all(browsers.map((b) => b.close()));
    }
}
