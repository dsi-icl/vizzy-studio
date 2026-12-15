import { expect, test, spyOn } from 'bun:test';

import { PlaybackClock, videoCorrection, syncVideo } from './playbackTiming';
const anchor = { anchorServerTime: 1000, anchorMediaTime: 0 };
test('continuous pongs age out the fastest sample and ignore invalid responses', () => {
    const clock = new PlaybackClock();
    const now = spyOn(Date, 'now').mockReturnValue(100000);
    try {
        clock.observe({ t0: 0, t1: 101, t2: 101 }, 2);
        for (let t = 2000; t <= 8000; t += 2000)
            clock.observe({ t0: t, t1: t + 205, t2: t + 205 }, t + 10);
        expect(clock.now()).toBe(100100);
        clock.observe({ t0: 10000, t1: 10205, t2: 10205 }, 10010);
        clock.observe({ t0: 10001, t1: 1, t2: 4000 }, 10012);
        expect(clock.now()).toBe(100200);
        clock.reset();
        expect(clock.now()).toBe(100000);
    } finally {
        now.mockRestore();
    }
});
test('video correction is symmetric and follows the shortest loop distance', () => {
    for (const current of [3, 7])
        expect(videoCorrection(anchor, 6000, current, 10, true)).toMatchObject({
            seek: true,
            target: 5,
            rate: 1
        });
    for (const [now, current] of [
        [11010, 9.99],
        [10990, 0.01]
    ])
        expect(videoCorrection(anchor, now, current, 10, true)).toMatchObject({
            seek: false,
            rate: 1
        });
    expect(videoCorrection(anchor, 6000, 4.9, 10, true).rate).toBeGreaterThan(1);
    expect(videoCorrection(anchor, 6000, 5.1, 10, true).rate).toBeLessThan(1);
    expect(videoCorrection(anchor, 22000, 10, 10, false)).toMatchObject({
        target: 10,
        ended: true,
        seek: false
    });
});
test('an in-flight seek cannot be restarted on every frame', () => {
    const video = {
        seeking: true,
        currentTime: 2,
        duration: 10,
        playbackRate: 1
    } as HTMLVideoElement;
    syncVideo(video, anchor, 16000, 0, true);
    expect(video.currentTime).toBe(2);
});

test('small delays settle without seeking, across loop boundaries and clock noise', () => {
    for (const offset of [-0.08, 0.08]) {
        const duration = 2.6;
        let current = 2.4 + offset;
        for (let frame = 0; frame < 100; frame++) {
            const result = videoCorrection(anchor, 3400 + frame * 20, current, duration, true);
            expect(result.seek).toBe(false);
            expect(Math.abs(result.rate - 1)).toBeLessThanOrEqual(0.05001);
            current = (current + result.rate * 0.02) % duration;
        }
        expect(Math.abs(current - 1.8)).toBeLessThan(0.021);
    }
    for (const noise of [-10, 0, 10])
        expect(videoCorrection(anchor, 2000 + noise, 1, 10, true).rate).toBe(1);
});
test('a loop delay is corrected with stable rates and a large stall seeks once', () => {
    for (const current of [0.9, 0.91, 0.92])
        expect(videoCorrection(anchor, 2000, current, 10, true).rate).toBe(1.05);
    expect(videoCorrection(anchor, 2000, 1.025, 10, true).rate).toBe(0.975);
    expect(videoCorrection(anchor, 2000, 0.2, 10, true)).toMatchObject({
        seek: true,
        target: 1,
        rate: 1
    });
});
