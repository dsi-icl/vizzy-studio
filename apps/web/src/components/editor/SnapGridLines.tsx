import type { SnapGrid, StageLayout } from '@repo/db/schema';
import type Konva from 'konva';
import { useMemo } from 'react';
import { Shape } from 'react-konva';

import { getStageLogicalSize } from '~/lib/editorHelpers';
import { snapSteps } from '~/lib/snapGrid';

/** Closest the step lines may sit on screen, in pixels. */
const MIN_GAP = 6;

function token(name: string) {
    return typeof document === 'undefined'
        ? ''
        : getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * The snap lines, drawn very lightly over the stage while something is dragged or resized with
 * Snap on (decision 87). Screen edges are slightly stronger. Each line is a dark and a light
 * stroke together, so it reads on any slide without taking a colour of its own.
 */
export function SnapGridLines({
    layout,
    grid,
    scale
}: {
    layout: StageLayout;
    grid: SnapGrid;
    /** Screen pixels per stage pixel. */
    scale: number;
}) {
    const colours = useMemo(() => ({ dark: token('--stage'), light: token('--on-stage') }), []);
    const { width, height } = getStageLogicalSize(layout);
    const step = snapSteps(layout, grid);
    // Zoomed far out, the steps would merge into a haze: keep the screen edges only.
    const dense = Math.min(step.x, step.y) * scale < MIN_GAP;

    const draw = (edges: boolean) => (ctx: Konva.Context, shape: Konva.Shape) => {
        ctx.beginPath();
        for (let i = 1; i * step.x < width; i++) {
            if ((i % grid.across === 0) !== edges) continue;
            ctx.moveTo(i * step.x, 0);
            ctx.lineTo(i * step.x, height);
        }
        for (let i = 1; i * step.y < height; i++) {
            if ((i % grid.down === 0) !== edges) continue;
            ctx.moveTo(0, i * step.y);
            ctx.lineTo(width, i * step.y);
        }
        ctx.strokeShape(shape);
    };

    return (
        <>
            {(dense ? [true] : [false, true]).map((edges) =>
                [
                    { stroke: colours.dark, strokeWidth: 3 },
                    { stroke: colours.light, strokeWidth: 1 }
                ].map((line) => (
                    <Shape
                        key={`${edges ? 'edge' : 'step'}-${line.strokeWidth}`}
                        name="snap-grid"
                        sceneFunc={draw(edges)}
                        stroke={line.stroke}
                        strokeWidth={line.strokeWidth}
                        strokeScaleEnabled={false}
                        opacity={edges ? 0.45 : 0.18}
                        listening={false}
                        perfectDrawEnabled={false}
                    />
                ))
            )}
        </>
    );
}
