import { describe, expect, test } from 'bun:test';

import { MIN_LAYER_DIMENSION, fitSizeToWallWidth } from './fitSizeToViewport';

const WALL = { width: 1920, height: 1080 };

function topOf(fit: { height: number; cy: number }) {
    return fit.cy - fit.height / 2;
}

describe('fitSizeToWallWidth', () => {
    test('centres a layer shorter than the wall', () => {
        const fit = fitSizeToWallWidth(2000, 1000, WALL.width, WALL.height);
        expect(fit.width).toBe(1920);
        expect(fit.height).toBe(960);
        expect(topOf(fit)).toBe(60);
        // Equal bands above and below.
        expect(WALL.height - fit.height - topOf(fit)).toBe(60);
    });

    test('anchors a layer taller than the wall to the top', () => {
        const fit = fitSizeToWallWidth(1000, 2000, WALL.width, WALL.height);
        expect(fit.width).toBe(1920);
        expect(fit.height).toBe(3840);
        expect(topOf(fit)).toBe(0);
        // Overflow hangs below the wall, to be dragged up into view.
        expect(fit.height - WALL.height).toBe(2760);
    });

    test('keeps an extreme aspect ratio above the minimum height', () => {
        const fit = fitSizeToWallWidth(4000, 1, WALL.width, WALL.height);
        // Math.round(1920 * (1 / 4000)) is 0, which would hide the layer.
        expect(fit.height).toBe(MIN_LAYER_DIMENSION);
        expect(topOf(fit)).toBe((WALL.height - MIN_LAYER_DIMENSION) / 2);
    });

    test('always spans the full wall width and centres horizontally', () => {
        for (const [w, h] of [
            [2000, 1000],
            [1000, 2000],
            [4000, 1]
        ]) {
            const fit = fitSizeToWallWidth(w, h, WALL.width, WALL.height);
            expect(fit.width).toBe(WALL.width);
            expect(fit.cx - fit.width / 2).toBe(0);
        }
    });

    test('spans a multi-screen wall', () => {
        const fit = fitSizeToWallWidth(2000, 1000, 1920 * 3, 1080 * 2);
        expect(fit.width).toBe(5760);
        expect(fit.height).toBe(2880);
        expect(topOf(fit)).toBe(0);
    });
});
