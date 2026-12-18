import type { SnapGrid, StageLayout } from '@repo/db/schema';

/** The finest step offered, in pixels. */
const MIN_SNAP_STEP = 16;
/** Today's density: 16 across and 9 down (120 px on a 1920 × 1080 screen). */
const PREFERRED = { across: 16, down: 9 } as const;

/**
 * Divisions per screen that give whole-pixel steps (decision 87), so the grid always lands on
 * screen edges. Steps finer than 16 px are not offered.
 */
export function snapDivisions(length: number): number[] {
    const options: number[] = [];
    for (let n = 1; n <= length / MIN_SNAP_STEP; n++) if (length % n === 0) options.push(n);
    return options.length ? options : [1];
}

function nearest(options: number[], target: number) {
    return options.reduce((best, n) => (Math.abs(n - target) < Math.abs(best - target) ? n : best));
}

export function defaultSnapGrid(layout: StageLayout): SnapGrid {
    return {
        across: nearest(snapDivisions(layout.screenWidth), PREFERRED.across),
        down: nearest(snapDivisions(layout.screenHeight), PREFERRED.down)
    };
}

export function isSnapGridFor(layout: StageLayout, grid: SnapGrid) {
    return (
        snapDivisions(layout.screenWidth).includes(grid.across) &&
        snapDivisions(layout.screenHeight).includes(grid.down)
    );
}

/** The stage's grid, or the default when it has none or it no longer fits the layout. */
export function snapGridOf(layout: StageLayout, grid: SnapGrid | undefined): SnapGrid {
    return grid && isSnapGridFor(layout, grid) ? grid : defaultSnapGrid(layout);
}

/** Step sizes in stage pixels. */
export function snapSteps(layout: StageLayout, grid: SnapGrid) {
    return { x: layout.screenWidth / grid.across, y: layout.screenHeight / grid.down };
}
