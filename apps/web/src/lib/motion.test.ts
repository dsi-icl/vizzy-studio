import { test, expect } from 'bun:test';

import { canvasFields, layerFromFields } from './canvasFields';
import { entrance, poseAt, motionSchema } from './motion';
import type { Layer } from './types';
test('motion is relative to one server epoch and survives field history', () => {
    const at = poseAt(entrance, 500);
    expect(at.dy).toBe(40);
    expect(at.opacity).toBe(0.5);
    expect(poseAt(entrance, -200).opacity).toBe(0);
    expect(poseAt(entrance, 1200).opacity).toBe(1);
    expect(poseAt({ ...entrance, repeat: true }, 3500)).toEqual(at);
    const layer = { numericId: 5, type: 'shape', config: { motion: entrance } } as Layer;
    expect(layerFromFields(5, canvasFields(layer)).config.motion).toEqual(entrance);
    expect(
        motionSchema.safeParse({ ...entrance, frames: [entrance.frames[0], entrance.frames[0]] })
            .success
    ).toBe(false);
});

import { frameAt } from './imageTimeline';
test('animated image phase respects unequal delays and finite repetitions', () => {
    const ends = [30, 130, 200];
    expect([0, 29, 30, 129, 130, 199, 200, 229, 400].map((t) => frameAt(ends, t, 1))).toEqual([
        0, 0, 1, 1, 2, 2, 0, 0, 2
    ]);
    expect(frameAt(ends, 20000030, Infinity)).toBe(1);
});
