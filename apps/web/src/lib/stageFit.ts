import type { StageLayout } from '@repo/db/schema';

/**
 * A wall this many screens across or fewer is shown whole on the editor's canvas, as the
 * prototype's detail view shows up to five columns at once (`localCanvas`).
 */
export const WHOLE_WALL_COLUMNS = 5;

/** The smallest stage scale, so a collapsed slot still draws something. */
const MIN_SCALE = 0.01;

/**
 * Screen pixels per wall pixel on the editor's canvas. A wall of up to `WHOLE_WALL_COLUMNS`
 * screens across fits the slot whole, by its width or its height; a wider wall fills the slot's
 * height and scrolls sideways, with the whole-wall strip above it to find the way.
 */
export function stageFitScale(layout: StageLayout, slot: { width: number; height: number }) {
    const height = slot.height / (layout.rows * layout.screenHeight);
    if (layout.columns > WHOLE_WALL_COLUMNS || slot.width <= 0) return Math.max(MIN_SCALE, height);
    return Math.max(
        MIN_SCALE,
        Math.min(height, slot.width / (layout.columns * layout.screenWidth))
    );
}
