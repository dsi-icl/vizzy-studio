/// <reference types="bun" />
import assert from 'node:assert/strict';

import { chromium } from 'playwright';

import { videoCorrection } from '../src/lib/playbackTiming';
import { frameStats } from '../src/lib/timingProbe';
const browser = await chromium.launch(
    process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
);
try {
    const pages = await Promise.all([browser.newPage(), browser.newPage()]);
    const anchor = Date.now() + 800;
    const results = await Promise.all(
        pages.map((page, i) =>
            page.evaluate(
                async ({ anchor, i }) => {
                    document.body.innerHTML = '<canvas width="640" height="360"></canvas>';
                    const ctx = document.querySelector('canvas')!.getContext('2d')!;
                    await new Promise((r) => setTimeout(r, i ? 950 : 50));
                    const frames: { now: number; pose: number }[] = [];
                    await new Promise<void>((resolve) => {
                        function frame() {
                            const now = Date.now();
                            if (now >= anchor) {
                                const pose = Math.min(1, (now - anchor) / 1800);
                                ctx.fillStyle = '#123';
                                ctx.fillRect(0, 0, 640, 360);
                                ctx.fillStyle = 'orange';
                                ctx.fillRect(1280 * pose - i * 640, 0, 12, 360);
                                frames.push({ now, pose });
                                if (now >= anchor + 2000) {
                                    resolve();
                                    return;
                                }
                            }
                            if (i) setTimeout(() => requestAnimationFrame(frame), 25);
                            else requestAnimationFrame(frame);
                        }
                        frame();
                    });
                    return frames;
                },
                { anchor, i }
            )
        )
    );
    const [a, b] = results;
    assert(a.length > 10 && b.length > 10);
    assert.equal(a.at(-1)!.pose, 1);
    assert.equal(b.at(-1)!.pose, 1);
    const skew = a
        .filter((f) => f.now >= b[0].now)
        .map(
            (f) =>
                Math.abs(
                    f.pose -
                        b
                            .slice()
                            .reverse()
                            .find((g) => g.now <= f.now)!.pose
                ) * 1800
        );
    console.log(
        'Synthetic panel counts',
        a.length,
        b.length,
        'displayed pose skew (ms)',
        frameStats(skew)
    );
    for (const delay of [0, 50, 175, 750]) {
        const correction = videoCorrection(
            { anchorMediaTime: 0, anchorServerTime: anchor },
            anchor + 1000,
            1 - delay / 1000,
            10,
            true
        );
        assert.equal(correction.seek, delay > 500);
    }
} finally {
    await browser.close();
}
