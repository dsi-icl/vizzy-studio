import { expect, test } from 'bun:test';

import { controllerStageScale } from '../../src/lib/controllerStageScale';

const wall2x2 = { width: 3840, height: 2160 };
const wall16x4 = { width: 30720, height: 4320 };

test('a phone shows the whole wall instead of a cropped strip', () => {
    const phone = { width: 351, height: 520 };
    const { scale, whole } = controllerStageScale(phone, wall2x2);
    expect(whole).toBe(true);
    expect(wall2x2.width * scale).toBeLessThanOrEqual(phone.width);
    expect(wall2x2.height * scale).toBeLessThanOrEqual(phone.height);
    expect(wall16x4.width * controllerStageScale(phone, wall16x4).scale).toBeLessThanOrEqual(
        phone.width
    );
});

test('a tablet shows the whole of a wall that fits without shrinking it much', () => {
    const tablet = { width: 720, height: 690 };
    const { scale, whole } = controllerStageScale(tablet, wall2x2);
    expect(whole).toBe(true);
    expect(wall2x2.width * scale).toBeLessThanOrEqual(tablet.width);
});

test('a desk fills the height and scrolls along a wide wall', () => {
    const desk = { width: 1100, height: 600 };
    const { scale, whole } = controllerStageScale(desk, wall16x4);
    expect(whole).toBe(false);
    expect(wall16x4.height * scale).toBeCloseTo(desk.height);
    expect(wall16x4.width * scale).toBeGreaterThan(desk.width);
});
