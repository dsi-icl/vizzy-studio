/// <reference types="bun" />
import assert from 'node:assert/strict';

import { chromium } from 'playwright';

import { demux } from './playback-demux';
import { dueFrame } from './playback-scheduled';
import { compareSeams, type SeamSample } from './playback-seams';
const bundle = await Bun.build({
    entrypoints: ['apps/web/tools/playback-sampling.ts'],
    target: 'browser'
});
if (!bundle.success) throw new AggregateError(bundle.logs);
const moduleURL =
    'data:text/javascript;base64,' +
    Buffer.from(await bundle.outputs[0].arrayBuffer()).toString('base64');
const fixture =
    process.argv.find((arg) => arg.startsWith('--clip='))?.slice(7) ??
    process.argv.find((arg) => arg.startsWith('--webm='))?.slice('--webm='.length) ??
    'tooling/development/media/wave.webm';
assert(!(process.argv.includes('--native') && process.argv.includes('--scheduled')));
const scheduled = process.argv.includes('--scheduled');
const benchmark = scheduled || process.argv.includes('--native');
assert(!benchmark || !process.argv.includes('--buffered'));
const avc = fixture.toLowerCase().endsWith('.mp4');
const { packets, codec } = benchmark ? demux(fixture, avc) : { packets: [], codec: '' };
const film =
    (avc ? 'data:video/mp4;base64,' : 'data:video/webm;base64,') +
    Buffer.from(await Bun.file(fixture).arrayBuffer()).toString('base64');
const handover = process.argv.includes('--handover');
async function openEditors() {
    const { fixtures } = await Bun.file('apps/web/tests/.fixtures/seed-manifest.json').json();
    return Promise.all(
        browsers.map(async (browser, index) => {
            const page = await browser.newPage({
                storageState: 'apps/web/tests/.auth/user_editor.json',
                viewport: { width: 1440, height: 900 }
            });
            await page.goto(
                'http://localhost:' +
                    (29486 + index) +
                    '/quarry/editor/' +
                    fixtures.convergenceProjectId +
                    '/' +
                    fixtures.convergenceCommitId +
                    '/' +
                    fixtures.convergenceSlideId
            );
            // Select the layer in the inspector's Layers list; its position is in the Element tab.
            await page.getByRole('tab', { name: 'Layers' }).click();
            await page
                .getByRole('tabpanel', { name: 'Layers' })
                .getByRole('button', { name: /^Editable harness layer Hide / })
                .getByText('Editable harness layer', { exact: true })
                .click();
            await page.getByRole('tab', { name: 'Element' }).click();
            await page
                .getByRole('group', { name: 'Units' })
                .getByRole('button', { name: 'Pixels' })
                .click();
            const field = page.getByRole('textbox', { name: 'X, pixels' });
            await field.waitFor();
            return field;
        })
    );
}
const browsers = [await chromium.launch()];
try {
    browsers.push(await chromium.launch());
    const pages = await Promise.all(
        browsers.map((b) =>
            b.newPage(handover ? { storageState: 'apps/web/tests/.auth/user_admin.json' } : {})
        )
    );
    await Promise.all(
        pages.map(async (page, index) => {
            if (handover) await page.goto('http://localhost:29486/api/ready');
            else if (benchmark) {
                await page.route('http://localhost/probe', (route) =>
                    route.fulfill({ contentType: 'text/html', body: '<body></body>' })
                );
                await page.goto('http://localhost/probe');
            }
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
    const counters = benchmark
        ? await Promise.all(
              pages.map(async (page) => {
                  const session = await page.context().newCDPSession(page);
                  await session.send('Performance.enable');
                  return async () =>
                      (await session.send('Performance.getMetrics')).metrics.find(
                          (m) => m.name === 'TaskDuration'
                      )!.value;
              })
          )
        : [];
    const before = await Promise.all(counters.map((read) => read()));
    const editors = handover ? await openEditors() : undefined;
    const start = Date.now() + 700;
    const retire = async () => {
        if (!editors) return;
        const marker = process.env.VIZZY_TEST_DRAIN_REQUEST;
        assert(marker);
        await Bun.sleep(5400);
        const [first, second] = editors;
        const value = (await first.inputValue()) === '579' ? '578' : '579';
        await first.click();
        await first.press('ControlOrMeta+A');
        await first.pressSequentially(value);
        await first.press('Enter');
        const until = Date.now() + 2000;
        while ((await second.inputValue()) !== value && Date.now() < until) await Bun.sleep(25);
        assert.equal(
            await second.inputValue(),
            value,
            'Edit did not cross gateways before retirement'
        );
        await Bun.write(marker, 'drain');
        return value;
    };
    const edit = retire().then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
    );
    const [left, right] = await Promise.all(
        pages.map((page, index) =>
            page.evaluate(
                async ({
                    start,
                    index,
                    moduleURL,
                    buffered,
                    handover,
                    scheduled,
                    packets,
                    codec
                }) => {
                    const {
                        scheduledPlayer,
                        gatewaySampler,
                        PlaybackClock,
                        syncVideo,
                        framePresenter,
                        DecodedFrameGuard
                    } = (await import(moduleURL)) as typeof import('./playback-sampling');
                    const actual = Date.now.bind(Date);
                    Date.now = () => actual() + (index ? 320 : -120);
                    const clock = new PlaybackClock();
                    const anchor = { anchorServerTime: start, anchorMediaTime: 0 };
                    const video = document.querySelector('video')!;
                    const canvas = document.createElement('canvas');
                    canvas.hidden = true;
                    document.body.append(canvas);
                    const player = scheduled
                        ? scheduledPlayer(video, canvas, packets, codec)
                        : undefined;
                    const presenter = buffered
                        ? framePresenter(video, canvas, anchor, () => clock.now())
                        : undefined;
                    const decodeTime = () => clock.now() + (presenter?.lead ?? 0);
                    const frames: { at: number; error: number }[] = [];
                    const delay = (ms: number) =>
                        new Promise<void>((resolve) => setTimeout(resolve, ms));
                    let samples = 0;
                    const gateway = handover
                        ? gatewaySampler(index, () => clock.reconnect())
                        : undefined;
                    async function observe() {
                        if (gateway) {
                            const observation = await gateway.read();
                            if (observation) clock.observe(observation);
                            return;
                        }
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
                    const strip = document.createElement('canvas');
                    strip.width = 8;
                    strip.height = 32;
                    const ctx = strip.getContext('2d', { willReadFrequently: true })!;
                    const pixels: SeamSample[] = [];
                    let backwards = 0;
                    let lastPts: number | undefined;
                    let resumeAt = 0;
                    let running = true;
                    const samplePosition = () => {
                        if (!running) return;
                        const at = performance.timeOrigin + performance.now() - start;
                        // Keep the pixels and timestamp together even if the decoder advances.
                        const selected = player?.paint(clock.now() - start);
                        const snapshot =
                            !player && canvas.hidden && video.readyState >= 2
                                ? new VideoFrame(video)
                                : undefined;
                        const ptsUs =
                            selected ??
                            snapshot?.timestamp ??
                            (canvas.hidden ? undefined : presenter?.shownPtsUs);
                        if (player && selected !== undefined && selected !== lastPts) {
                            frames.push({ at, error: phase(selected / 1000 - at) });
                            lastPts = selected;
                        }
                        try {
                            if (ptsUs !== undefined) {
                                ctx.drawImage(
                                    snapshot ?? canvas,
                                    Math.floor(video.videoWidth / 2) - 4,
                                    0,
                                    8,
                                    video.videoHeight,
                                    0,
                                    0,
                                    8,
                                    32
                                );
                                const bytes = ctx.getImageData(0, 0, 8, 32).data;
                                pixels.push({ at, strip: String.fromCharCode(...bytes), ptsUs });
                            }
                        } finally {
                            snapshot?.close();
                        }
                        if (!player)
                            positions.push({
                                at,
                                error: phase(video.currentTime * 1000 - at - (presenter?.lead ?? 0))
                            });
                        if (at < 9200) requestAnimationFrame(samplePosition);
                    };
                    requestAnimationFrame(samplePosition);
                    const guard = new DecodedFrameGuard();
                    const frame: VideoFrameRequestCallback = (_, info) => {
                        const at = performance.timeOrigin + info.expectedDisplayTime - start;
                        if (at < (frames.at(-1)?.at ?? 0)) backwards++;
                        frames.push({
                            at,
                            error: phase(info.mediaTime * 1000 - at - (presenter?.lead ?? 0))
                        });
                        presenter?.capture(info.mediaTime);
                        if (
                            !video.paused &&
                            !guard.observe(video, anchor, decodeTime(), true, info)
                        )
                            syncVideo(video, anchor, decodeTime(), video.duration, true);
                        video.requestVideoFrameCallback(frame);
                    };
                    if (!player) video.requestVideoFrameCallback(frame);
                    let started = false;
                    let stalled = false,
                        resumed = false,
                        seeks = 0;
                    while (actual() - start < 9200) {
                        const at = actual() - start;
                        if (index && at >= 3400 && !stalled) {
                            if (player) player.pause();
                            else video.pause();
                            stalled = true;
                        }
                        if (index && stalled && at < 4200) {
                            await delay(30);
                            continue;
                        }
                        if (stalled && !resumed) {
                            resumeAt = at;
                            resumed = true;
                            started = false;
                        }
                        if (player) {
                            if (!started) {
                                player.resume();
                                started = true;
                            }
                        } else if (video.paused) {
                            if (syncVideo(video, anchor, decodeTime(), video.duration, true).seek)
                                seeks++;
                            await video.play();
                        }
                        if (!index || at < 2800 || at > 4900) await observe();
                        await delay(80);
                    }
                    running = false;
                    player?.close();
                    const active = !canvas.hidden;
                    presenter?.close();
                    return {
                        resumeAt,
                        stats: player?.stats,
                        gateway: gateway?.close(),
                        active,
                        period,
                        frames,
                        positions,
                        pixels,
                        backwards,
                        seeks,
                        resumed,
                        samples
                    };
                },
                {
                    start,
                    index,
                    moduleURL,
                    handover,
                    scheduled,
                    packets,
                    codec,
                    buffered: process.argv.includes('--buffered')
                }
            )
        )
    );
    const failures: string[] = [];
    if (benchmark) {
        const pts = packets.map((p) => p.ptsUs).sort((a, b) => a - b);
        const after = await Promise.all(counters.map((read) => read()));
        for (const [i, panel] of [left, right].entries()) {
            const period = Math.round(panel.period * 1000);
            // Chromium and FFmpeg can round the same media tick to adjacent microseconds.
            const onTime = (p: SeamSample) =>
                Math.abs(
                    pts[dueFrame(pts, period, Math.round(p.at * 1000)) % pts.length] - p.ptsUs
                ) <= 1;
            const stable = panel.pixels.filter((p) => p.at >= 5100 && p.at < 9100);
            const recovered = panel.pixels.find((p) => p.at >= panel.resumeAt && onTime(p));
            console.log(
                'Deadline',
                i,
                JSON.stringify({
                    samples: stable.length,
                    misses: stable.filter((p) => !onTime(p)).length,
                    recoveryMs: i && recovered ? Math.round(recovered.at - panel.resumeAt) : null,
                    taskMs: Math.round(1000 * (after[i] - before[i])),
                    ...panel.stats
                })
            );
            if (i && !recovered) failures.push('No on-time frame after resuming');
        }
    }
    const outcome = await edit;
    if ('error' in outcome) throw outcome.error;
    if (editors) {
        assert.equal(
            await editors[1].inputValue(),
            outcome.value,
            'Survivor lost the acknowledged edit'
        );
        console.log('PASS collaborative edit during retirement');
        assert(
            left.gateway &&
                right.gateway &&
                left.gateway.resumed >= 5 &&
                left.gateway.samples > left.gateway.resumed &&
                right.gateway.samples > 10,
            'Missing gateway transition'
        );
        console.log('PASS clock handover', left.gateway, right.gateway);
    }
    if (scheduled || process.argv.includes('--buffered'))
        assert(left.active && right.active, 'Canvas presentation inactive');
    assert(
        right.resumed && (scheduled || right.seeks >= 2),
        'late join and stall must exercise resynchronisation'
    );
    console.log('Non-monotonic frame estimates', left.backwards, right.backwards);

    for (const [from, to] of [
        [1500, 3300],
        [5100, 9100]
    ]) {
        const within = (f: { at: number }) => f.at >= from && f.at < to;
        const samples = left.pixels.filter(within);
        const seam = compareSeams(samples, right.pixels.filter(within), left.period);
        const distinct = new Set(samples.map((p) => p.strip)).size;
        console.log('Seam', from, JSON.stringify({ ...seam, distinct }));
        assert(
            distinct > 1 && seam.pairs > (to - from) / 100,
            'Insufficient moving overlap samples'
        );
        // This coarse gate catches a sustained wrong image. Report the exact count for tuning.
        if (from >= 5000 && seam.equal < seam.pairs / 2)
            failures.push('Over half the sampled seam differs');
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
            if (scheduled && (name === 'playhead' || name === 'anchor')) continue;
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
            if (!(values.length > (to - from) / 200 && p95 < 180))
                failures.push(`Insufficient samples or excessive drift for ${name} at ${from} ms`);
        }
    }
    assert.equal(failures.length, 0, failures.join(', '));
} finally {
    await Promise.all(browsers.map((b) => b.close()));
}
