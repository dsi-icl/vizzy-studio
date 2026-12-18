import { describe, expect, test } from 'bun:test';

import { defaultSnapGrid, isSnapGridFor, snapDivisions, snapGridOf, snapSteps } from './snapGrid';

const hd = { columns: 16, rows: 4, screenWidth: 1920, screenHeight: 1080 };

describe('snap grid', () => {
    test('offers only divisions that give whole-pixel steps of at least 16 px', () => {
        const across = snapDivisions(1920);
        expect(across).toContain(16);
        expect(across).toContain(120);
        expect(across).not.toContain(7);
        expect(across).not.toContain(240);
        for (const n of across) expect(Number.isInteger(1920 / n)).toBe(true);
        expect(snapDivisions(1080)).toEqual([
            1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 18, 20, 24, 27, 30, 36, 40, 45, 54, 60
        ]);
    });

    test('defaults to 16 across and 9 down, 120 px on a 1920 × 1080 screen', () => {
        expect(defaultSnapGrid(hd)).toEqual({ across: 16, down: 9 });
        expect(snapSteps(hd, defaultSnapGrid(hd))).toEqual({ x: 120, y: 120 });
    });

    test('a screen that 16 or 9 does not divide takes the nearest whole division', () => {
        const odd = { columns: 2, rows: 1, screenWidth: 1000, screenHeight: 700 };
        const grid = defaultSnapGrid(odd);
        expect(grid).toEqual({ across: 20, down: 10 });
        expect(isSnapGridFor(odd, grid)).toBe(true);
    });

    test('a stored grid that no longer fits the layout falls back to the default', () => {
        expect(snapGridOf(hd, { across: 32, down: 6 })).toEqual({ across: 32, down: 6 });
        expect(snapGridOf(hd, { across: 7, down: 6 })).toEqual({ across: 16, down: 9 });
        expect(snapGridOf(hd, undefined)).toEqual({ across: 16, down: 9 });
    });
});
