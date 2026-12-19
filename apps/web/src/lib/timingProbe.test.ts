import { expect, test } from 'bun:test';

import { timingPong, probeLease, probeActive, frameStats } from './timingProbe';
test('overlay requires a live grant for the current launch', () => {
    const wall = { launchId: 'a', timingProbe: { launch: 'a', until: 301000 } };
    expect(probeActive(null, 1000)).toBe(false);
    expect(probeActive({ launchId: 'a' }, 1000)).toBe(false);
    expect(probeActive(wall, 1000)).toBe(true);
    expect(probeActive(wall, 301000)).toBe(false);
    expect(probeActive({ ...wall, launchId: 'b' }, 1000)).toBe(false);
    expect(probeActive({ ...wall, timingProbe: null }, 1000)).toBe(false);
});
test('tail gaps remain visible when most frames meet budget', () => {
    expect(frameStats([...Array(19).fill(16), 120])).toEqual({ p95: 16, max: 120 });
});

test('the probe fails closed after a launch change and cannot outlive its deadline', () => {
    const base = new ArrayBuffer(25);
    const view = new DataView(timingPong(base, 'a', 10000));
    expect(probeLease(view, 'a', 0)).toBe(4500);
    expect(probeLease(view, 'a', 9500)).toBe(500);
    expect(probeLease(view, 'a', 10000)).toBe(0);
    expect(probeLease(view, 'b', 0)).toBe(0);
    expect(probeLease(new DataView(base), 'a', 0)).toBe(0);
});
