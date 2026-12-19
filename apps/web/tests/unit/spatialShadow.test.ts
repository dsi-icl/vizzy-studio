import { expect, test } from 'bun:test';

import type { Pose } from '../../src/lib/layerWindow';
import { SpatialShadow } from '../../src/lib/spatialShadow';

const tile = { x: 0, y: 0, w: 1920, h: 1080 };
const far = { cx: 7000, cy: 540, width: 120, height: 260, rotation: 0, scaleX: 1, scaleY: 1 };
test('batch accounting keeps unknown records, charges for re-entry and discards state on reset', () => {
    const s = new SpatialShadow(tile);
    s.begin(2);
    s.move(1, far, far, 100, 20);
    s.keep(2);
    s.end();
    s.begin(2);
    s.move(1, far, far, 500, 20);
    s.keep(2);
    s.end();
    expect(s.stats).toMatchObject({ fullBytes: 126, candidateBytes: 96, omitted: 1, fallback: 2 });
    const here = { ...far, cx: 960 };
    s.begin(1);
    s.move(1, far, here, 550, 20);
    s.end();
    expect(s.stats).toMatchObject({ candidateBytes: 162, repairs: 1 });
    s.observe(1, here, true, 20, 550);
    s.observe(1, far, false, 20, 700);
    s.observe(1, { ...here, cx: 950 }, true, 20, 710);
    expect(s.stats).toMatchObject({ misses: 1, ghosts: 1, divergent: 1 });
    s.reset(1);
    s.observe(1, far, false, 20, 720);
    expect(s.stats.frames).toBe(3);
    s.begin(1);
    s.move(1, far, { ...far, scaleX: NaN }, 800, 20);
    s.end();
    expect(s.stats.fallback).toBe(3);
});
test('a leap over the viewport still intersects the swept movement envelope', () => {
    const s = new SpatialShadow(tile);
    s.begin(1);
    s.move(1, far, far, 1, 20);
    s.end();
    s.begin(1);
    s.move(1, far, { ...far, cx: -4000, rotation: 359, scaleX: -2 }, 600, 20);
    s.end();
    expect(s.stats.omitted).toBe(0);
});

// Independent full-stream reference. Interpolate at arrival, then sample every render.
function tween(a: Pose, b: Pose, t: number) {
    const out = { ...b };
    for (const key of Object.keys(b) as (keyof Pose)[])
        out[key] = a[key] + (b[key] - a[key]) * Math.min(1, t / 100);
    return out;
}
test('16 by 4 replay measures a drag, rotation, resize, reversal, jitter and reconnect', () => {
    function simulate(margin: number) {
        const totals = {
            fullBytes: 0,
            candidateBytes: 0,
            repairs: 0,
            frames: 0,
            misses: 0,
            ghosts: 0,
            divergent: 0
        };
        for (let i = 0; i < 64; i++) {
            const viewport = { ...tile, x: (i % 16) * tile.w, y: Math.floor(i / 16) * tile.h };
            const shadow = new SpatialShadow(viewport, margin);
            const moves = Array.from({ length: 300 }, (_, n) => ({
                at: 100 + n * 16 + (i % 2 ? 19 : 0) + (n % 31 === 0 ? 35 : 0),
                pose: {
                    ...far,
                    cx: 900 + 19000 * (1 - Math.abs(150 - n) / 150),
                    cy: 1000 + 1000 * Math.sin(n / 50),
                    width: 1250 + 500 * Math.cos(n / 45),
                    height: 54,
                    rotation: n === 132 ? 359 : n === 133 ? 1 : n * 1.5,
                    scaleX: n > 120 ? -1 : 1
                }
            }))
                .filter((_, n) => n !== 299 || i % 3 !== 0)
                .sort((a, b) => a.at - b.at);
            let start = far,
                target = far,
                at = 0,
                index = 0;
            for (let now = 0; now < 5200; now += 16) {
                while (index < moves.length && moves[index].at <= now) {
                    const move = moves[index++];
                    start = tween(start, target, move.at - at);
                    at = move.at;
                    target = move.pose;
                    if (index === 220 && i % 5 === 0) shadow.reset();
                    shadow.begin(1);
                    shadow.move(1, start, target, at, 20);
                    shadow.end();
                }
                const p = tween(start, target, now - at);
                const a = (p.rotation * Math.PI) / 180,
                    c = Math.abs(Math.cos(a)),
                    s = Math.abs(Math.sin(a));
                const x = Math.abs(p.width * p.scaleX) / 2,
                    y = Math.abs(p.height * p.scaleY) / 2;
                const w = x * c + y * s + 20,
                    h = x * s + y * c + 20;
                shadow.observe(
                    1,
                    p,
                    p.cx + w > viewport.x &&
                        p.cx - w < viewport.x + viewport.w &&
                        p.cy + h > viewport.y &&
                        p.cy - h < viewport.y + viewport.h,
                    20,
                    now
                );
            }
            for (const key of Object.keys(totals) as (keyof typeof totals)[])
                totals[key] += shadow.stats[key];
        }
        console.log('64-tile replay, extra margin in pixels', margin, JSON.stringify(totals));
        return totals;
    }
    const control = simulate(Infinity);
    expect(control).toMatchObject({
        candidateBytes: control.fullBytes,
        misses: 0,
        ghosts: 0,
        divergent: 0,
        repairs: 0
    });
    const totals = simulate(0);
    const wider = simulate(1920);
    expect(wider.candidateBytes).toBeGreaterThan(totals.candidateBytes);
    expect(wider.candidateBytes).toBeLessThan(control.fullBytes);
    expect(wider.divergent + wider.ghosts + wider.misses).toBeLessThan(
        totals.divergent + totals.ghosts + totals.misses
    );
    expect(totals.misses).toBe(0);
    expect(totals.divergent).toBeGreaterThan(0);
    expect(totals.fullBytes).toBe((64 * 300 - 22) * 33);
    expect(totals.candidateBytes).toBeLessThan(totals.fullBytes);
    expect(totals.repairs).toBeGreaterThan(0);
    expect(totals.frames).toBeGreaterThan(19000);
});
