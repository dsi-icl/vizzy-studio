import { describe, expect, test } from 'bun:test';

import { dragCompanions, transformLinePoints, translateLayer } from './editorLayerMove';
import type { LayerWithEditorState } from './types';

const config = (cx: number, cy: number, locked = false) => ({
    cx,
    cy,
    width: 100,
    height: 50,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 1,
    visible: true,
    locked
});
const shape = (numericId: number, cx: number, cy: number, locked = false) =>
    ({
        numericId,
        type: 'shape',
        shape: 'rectangle',
        fill: '#fff',
        strokeColor: '#000',
        strokeDash: [],
        strokeWidth: 1,
        cornerRadius: 0,
        config: config(cx, cy, locked)
    }) as LayerWithEditorState;
const line = (numericId: number, points: number[], paths?: number[][]) =>
    ({
        numericId,
        type: 'line',
        line: points,
        ...(paths ? { linePaths: paths } : {}),
        strokeColor: '#000',
        strokeDash: [],
        strokeWidth: 4,
        config: config(50, 25)
    }) as Extract<LayerWithEditorState, { type: 'line' }>;

describe('moving layers', () => {
    test('a layer moves by its centre and keeps the rest', () => {
        const moved = translateLayer(shape(1, 100, 200), 30, -20);
        expect(moved.config).toMatchObject({ cx: 130, cy: 180, width: 100, height: 50 });
    });

    test('a drawn line moves its points and its bounds', () => {
        const moved = translateLayer(line(2, [0, 0, 100, 50]), 10, 20);
        expect(moved.type === 'line' && moved.line).toEqual([10, 20, 110, 70]);
        expect(moved.config).toMatchObject({ cx: 60, cy: 45, width: 100, height: 50 });
    });

    test('an erased line moves every remaining path', () => {
        const moved = transformLinePoints(
            line(
                3,
                [0, 0, 10, 10],
                [
                    [0, 0, 10, 10],
                    [20, 20, 40, 40]
                ]
            ),
            ({ x, y }) => ({
                x: x * 2,
                y: y * 2
            })
        );
        expect(moved.linePaths).toEqual([
            [0, 0, 20, 20],
            [40, 40, 80, 80]
        ]);
        expect(moved.config).toMatchObject({ cx: 40, cy: 40, width: 80, height: 80 });
    });
});

describe('group drag', () => {
    const layers = new Map(
        [shape(1, 0, 0), shape(2, 10, 10), shape(3, 20, 20, true), shape(4, 30, 30)].map((l) => [
            l.numericId,
            l
        ])
    );

    test('dragging a selected layer carries the other selected, unlocked layers', () => {
        const ids = dragCompanions(['1', '2', '3'], layers, 1).map((l) => l.numericId);
        expect(ids).toEqual([2]);
    });

    test('dragging an unselected layer moves only that layer', () => {
        expect(dragCompanions(['1', '2'], layers, 4)).toEqual([]);
    });

    test('a single selection has no companions', () => {
        expect(dragCompanions(['1'], layers, 1)).toEqual([]);
    });
});
