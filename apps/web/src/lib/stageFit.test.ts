import { expect, test } from 'bun:test';

import { stageFitScale } from './stageFit';

const screens = (columns: number, rows: number) => ({
    columns,
    rows,
    screenWidth: 1920,
    screenHeight: 1080
});

test('a 2 × 1 wall in a narrow slot fits its width, whole', () => {
    const scale = stageFitScale(screens(2, 1), { width: 638, height: 313 });
    expect(scale * 2 * 1920).toBeCloseTo(638, 6);
    expect(scale * 1080).toBeLessThanOrEqual(313);
});

test('a tall wall fits its height, whole', () => {
    const scale = stageFitScale(screens(1, 3), { width: 900, height: 400 });
    expect(scale * 3 * 1080).toBeCloseTo(400, 6);
    expect(scale * 1920).toBeLessThanOrEqual(900);
});

test('a wall wider than five screens fills the height and scrolls', () => {
    const scale = stageFitScale(screens(16, 4), { width: 638, height: 313 });
    expect(scale * 4 * 1080).toBeCloseTo(313, 6);
    expect(scale * 16 * 1920).toBeGreaterThan(638);
});

test('an unmeasured width falls back to the height', () => {
    expect(stageFitScale(screens(2, 1), { width: 0, height: 540 })).toBeCloseTo(0.5, 6);
});
