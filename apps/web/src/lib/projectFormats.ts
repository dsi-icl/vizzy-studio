import type { StageLayout } from '@repo/db/schema';

import { formatLabel } from './projectRole';

type Formats = {
    defaultStageId?: string | null;
    stages: ReadonlyArray<{ id: string; order?: number; layout: StageLayout }>;
};

/**
 * A card's formats chip shows at most this many characters of formats beside its glyph: 18
 * characters of 13 px monospace (about 140 px), the 72 px glyph box and the chip's padding fit the
 * narrowest card's art (260 px, less its 8 px insets). "16 × 4 · 2 × 2" (14) fits; past the budget,
 * as "16 × 4 · 2 × 2 · 1 × 1" (22), the chip shows the first format and "+N".
 */
export const CARD_FORMATS_CHARACTERS = 18;

const SEPARATOR = ' · ';

/** A project's formats: its own wall's (the default stage) first, then the others in order. */
export function formatsOf(project: Formats): StageLayout[] {
    const own = project.stages.find((s) => s.id === project.defaultStageId) ?? project.stages[0];
    if (!own) return [];
    const others = project.stages
        .filter((s) => s !== own)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return [own, ...others].map((s) => s.layout);
}

/**
 * What a formats chip shows (decision 68): the glyph of `glyph`, the project's own wall, then
 * `shown` joined by "·", then "+`more`" when a card cannot fit them all. `label` names every
 * format, for the chip's accessible name and tooltip.
 */
export type FormatsChip = { glyph: StageLayout; shown: string[]; more: number; label: string };

export function formatsChip(
    project: Formats,
    maxCharacters = Number.POSITIVE_INFINITY
): FormatsChip | null {
    const layouts = formatsOf(project);
    const glyph = layouts[0];
    if (!glyph) return null;
    const all = layouts.map(formatLabel);
    const label = `Formats: ${all.join(', ')}`;
    if (all.join(SEPARATOR).length <= maxCharacters) return { glyph, shown: all, more: 0, label };
    return { glyph, shown: all.slice(0, 1), more: all.length - 1, label };
}
