import { describe, expect, test } from 'bun:test';

import { stripSize, visibleSpan } from './wallStrip';

const wall = { width: 16 * 1920, height: 4 * 1080 };

describe('whole-wall strip', () => {
    test('keeps the wall aspect ratio and fills the width when it can', () => {
        const size = stripSize(wall, { width: 400, height: 800 });
        expect(size.width).toBe(400);
        expect(size.width / size.height).toBeCloseTo(wall.width / wall.height, 6);
    });

    test('is at most 76 px tall above the canvas, centred by the caller', () => {
        const size = stripSize(wall, { width: 2000, height: 1000 });
        expect(size.height).toBe(76);
        expect(size.width / size.height).toBeCloseTo(wall.width / wall.height, 6);
    });

    test('keeps room for the stage in a short column', () => {
        const size = stripSize(wall, { width: 2000, height: 300 });
        expect(size.height).toBe(60);
    });

    test('has no size before it is measured', () => {
        expect(stripSize(wall, { width: 0, height: 0 })).toEqual({ width: 0, height: 0 });
    });

    test('the viewport box is the stage area shown, in wall units', () => {
        const scale = 0.05;
        expect(visibleSpan(wall.width, { scrollLeft: 300, clientWidth: 500, scale })).toEqual({
            x: 6000,
            width: 10000
        });
    });

    test('the viewport box never leaves the wall', () => {
        expect(visibleSpan(wall.width, { scrollLeft: 0, clientWidth: 5000, scale: 0.05 })).toEqual({
            x: 0,
            width: wall.width
        });
        expect(
            visibleSpan(wall.width, { scrollLeft: 99999, clientWidth: 500, scale: 0.05 }).x
        ).toBe(wall.width - 10000);
    });
});
