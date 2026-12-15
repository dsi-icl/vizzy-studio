/// <reference types="bun" />
import assert from 'node:assert/strict';

import { chromium } from 'playwright';

const bundle = await Bun.build({
    entrypoints: ['apps/web/src/lib/playbackTiming.ts'],
    target: 'browser'
});
if (!bundle.success) throw new AggregateError(bundle.logs);
const moduleURL =
    'data:text/javascript;base64,' +
    Buffer.from(await bundle.outputs[0].arrayBuffer()).toString('base64');
const film =
    'data:video/webm;base64,' +
    Buffer.from(await Bun.file('tooling/development/media/wave.webm').arrayBuffer()).toString(
        'base64'
    );
const browsers = [await chromium.launch()];
try {
    browsers.push(await chromium.launch());
    const pages = await Promise.all(browsers.map((b) => b.newPage()));
    await Promise.all(
        pages.map(async (page, index) => {
            await page.exposeFunction('sample', async (n: number) => {
                const latency = index ? [30, 8, 110, 15][n % 4] : 5;
                await Bun.sleep(latency);
                const server = Date.now();
                await Bun.sleep(latency + (index ? (n % 3) * 8 : 0));
                return server;
            });
            await page.setContent('<video muted loop src="' + film + '"></video>');
            await page.waitForFunction(() => document.querySelector('video')!.readyState >= 2);
        })
    );
    const start = Date.now() + 700;
    const [left, right] = await Promise.all(
        pages.map((page, index) =>
            page.evaluate(
                async ({ start, index, moduleURL }) => {
                    const { PlaybackClock, syncVideo } = (await import(
                        moduleURL
                    )) as typeof import('../src/lib/playbackTiming');
                    const actual = Date.now.bind(Date);
                    Date.now = () => actual() + (index ? 320 : -120);
                    const clock = new PlaybackClock();
                    const anchor = { anchorServerTime: start, anchorMediaTime: 0 };
                    const video = document.querySelector('video')!;
                    const frames: { at: number; error: number }[] = [];
                    const delay = (ms: number) =>
                        new Promise<void>((resolve) => setTimeout(resolve, ms));
                    let samples = 0;
                    async function observe() {
                        const t0 = Date.now();
                        const t1 = await (
                            window as unknown as { sample: (n: number) => Promise<number> }
                        ).sample(samples++);
                        clock.observe({ t0, t1, t2: t1 });
                    }
                    await observe();
                    await delay(start - actual() + (index ? 850 : 0));
                    const positions: typeof frames = [];
                    const period = video.duration * 1000;
                    const phase = (ms: number) => ms - Math.round(ms / period) * period;
                    let backwards = 0;
                    const samplePosition = () => {
                        const at = actual() - start;
                        positions.push({ at, error: phase(video.currentTime * 1000 - at) });
                        if (at < 9200) requestAnimationFrame(samplePosition);
                    };
                    requestAnimationFrame(samplePosition);
                    const frame: VideoFrameRequestCallback = (_, info) => {
                        const at = performance.timeOrigin + info.expectedDisplayTime - start;
                        if (at < (frames.at(-1)?.at ?? 0)) backwards++;
                        frames.push({ at, error: phase(info.mediaTime * 1000 - at) });
                        if (!video.paused)
                            syncVideo(video, anchor, clock.now(), video.duration, true);
                        video.requestVideoFrameCallback(frame);
                    };
                    video.requestVideoFrameCallback(frame);
                    let stalled = false,
                        resumed = false,
                        seeks = 0;
                    while (actual() - start < 9200) {
                        const at = actual() - start;
                        if (index && at >= 3400 && !stalled) {
                            video.pause();
                            stalled = true;
                        }
                        if (index && stalled && at < 4200) {
                            await delay(30);
                            continue;
                        }
                        if (stalled) resumed = true;
                        if (video.paused) {
                            if (syncVideo(video, anchor, clock.now(), video.duration, true).seek)
                                seeks++;
                            await video.play();
                        }
                        if (!index || at < 2800 || at > 4900) await observe();
                        await delay(80);
                    }
                    return { frames, positions, backwards, seeks, resumed, samples };
                },
                { start, index, moduleURL }
            )
        )
    );
    assert(
        right.resumed && right.seeks >= 2,
        'late join and stall must exercise resynchronisation'
    );
    console.log('Non-monotonic frame estimates', left.backwards, right.backwards);
    for (const [from, to] of [
        [1500, 3300],
        [5100, 9100]
    ]) {
        const within = (f: { at: number }) => f.at >= from && f.at < to;
        const compare = (key: 'frames' | 'positions', maximumGap: number) => {
            const pairs: number[] = [];
            for (const f of right[key].filter(within)) {
                const near = left[key].reduce((a, b) =>
                    Math.abs(a.at - f.at) < Math.abs(b.at - f.at) ? a : b
                );
                if (Math.abs(near.at - f.at) < maximumGap)
                    pairs.push(Math.abs(near.error - f.error));
            }
            return pairs;
        };
        for (const [name, values] of Object.entries({
            pair: compare('frames', 100),
            playhead: compare('positions', 35),
            anchor: [...left.positions, ...right.positions]
                .filter(within)
                .map((f) => Math.abs(f.error)),
            left: left.frames.filter(within).map((f) => Math.abs(f.error)),
            right: right.frames.filter(within).map((f) => Math.abs(f.error))
        })) {
            values.sort((a, b) => a - b);
            const p95 = values[Math.floor(values.length * 0.95)];
            console.log({
                from,
                to,
                name,
                frames: values.length,
                p50: values[Math.floor(values.length / 2)],
                p95,
                max: values.at(-1)
            });
            assert(
                values.length > (to - from) / 200 && p95 < 180,
                'Insufficient decoded frames or excessive drift in ms'
            );
        }
    }
} finally {
    await Promise.all(browsers.map((b) => b.close()));
}
