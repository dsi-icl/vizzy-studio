import { describe, expect, test } from 'bun:test';

import { diffLimits, diffTooLarge } from './codeDiff';

const lines = (count: number) => Array.from({ length: count }, (_, i) => 'line ' + i).join('\n');

describe('diffTooLarge', () => {
    test('accepts ordinary sources', () => {
        expect(diffTooLarge('const a = 1;\n', 'const a = 2;\n')).toBeUndefined();
        expect(diffTooLarge('', '')).toBeUndefined();
    });

    test('bounds characters on either side', () => {
        const short = ('y'.repeat(2999) + '\n').repeat(diffLimits.characters / 3000);
        expect(diffTooLarge(short, '')).toBeUndefined();
        expect(diffTooLarge('', short + 'x')).toMatch(/characters/);
        expect(diffTooLarge(short + 'x', '')).toMatch(/characters/);
    });

    test('bounds lines at the limit', () => {
        expect(diffTooLarge(lines(diffLimits.lines), '')).toBeUndefined();
        expect(diffTooLarge('', lines(diffLimits.lines + 1))).toMatch(/lines/);
    });

    test('refuses minified sources with one long line', () => {
        const at = 'x'.repeat(diffLimits.lineLength);
        expect(diffTooLarge(at, 'a\n' + at + '\nb')).toBeUndefined();
        expect(diffTooLarge('a', 'a\n' + at + 'x')).toMatch(/line longer/);
        expect(diffTooLarge(at + 'x\n', '')).toMatch(/line longer/);
    });
});
