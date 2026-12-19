import { stageLayoutsEqual, type StageLayout } from '@repo/db/schema';

export const UNKNOWN_DISPLAY_LAYOUT = 'Choose one of the facility’s displays.';

/**
 * Decision 104: projects, formats and signage loops take a layout from one of the facility's
 * `displays`; administrators make other sizes by adding a display in Operations. A layout kept
 * unchanged from `current` stays, so content made before still saves.
 */
export function requireDisplayLayout(
    layout: StageLayout,
    displays: readonly { layout: StageLayout }[],
    current?: StageLayout
) {
    if (current !== undefined && stageLayoutsEqual(current, layout)) return;
    if (!displays.some((display) => stageLayoutsEqual(display.layout, layout)))
        throw new Error(UNKNOWN_DISPLAY_LAYOUT);
}
