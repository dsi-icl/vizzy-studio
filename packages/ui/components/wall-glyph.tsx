import { cn } from '@repo/ui/lib/utils';
import type { CSSProperties } from 'react';

/** A wall's geometry: columns × rows screens of screenWidth × screenHeight pixels. */
type WallGeometry = {
    columns: number;
    rows: number;
    screenWidth: number;
    screenHeight: number;
};

type CellState = 'on' | 'sel' | 'dim';

/**
 * Wall glyph (prototype `VK.glyph`): one cell per screen at true relative proportion, so a portrait
 * screen reads as portrait, with a 1 px gap between screens. `cell(x, y)` marks screens: `sel`
 * (accent, a footprint), `dim` (offline or outside), `on`.
 *
 * Two sizings:
 * - `boxed`: the glyph is fitted into a fixed box (by default the list box, `w-glyph-box-w` ×
 *   `h-glyph-box-h`; `className` sizes the box): as wide as the box allows, never taller, centred and
 *   never overflowing. Lists of walls and formats use it so their text never shifts (decision 70).
 * - otherwise `size` is the height in pixels of a screen `unit` pixels tall; pass the tallest screen
 *   of the walls shown together as `unit` so their glyphs share one scale (by default each wall is
 *   drawn at its own scale).
 */
function WallGlyph({
    wall,
    boxed = false,
    size = 4,
    unit = wall.screenHeight,
    cell,
    label,
    className
}: {
    wall: WallGeometry;
    boxed?: boolean;
    size?: number;
    unit?: number;
    cell?: (x: number, y: number) => CellState;
    label?: string;
    className?: string;
}) {
    const { columns, rows, screenWidth, screenHeight } = wall;
    const cells = [];
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
            const state = cell ? cell(x, y) : 'on';
            cells.push(
                <span
                    key={`${x}:${y}`}
                    className={cn(
                        'block',
                        state === 'sel' ? 'bg-accent' : state === 'dim' ? 'bg-line-3' : 'bg-glyph'
                    )}
                    style={boxed ? { aspectRatio: `${screenWidth} / ${screenHeight}` } : undefined}
                />
            );
        }
    }
    const glyph = {
        'data-slot': 'wall-glyph',
        role: 'img',
        'aria-label': label ?? `${columns} by ${rows} screens`
    } as const;
    if (!boxed) {
        const style: CSSProperties = {
            gridTemplateColumns: `repeat(${columns}, ${(screenWidth / unit) * size}px)`,
            gridTemplateRows: `repeat(${rows}, ${(screenHeight / unit) * size}px)`
        };
        return (
            <span {...glyph} className={cn('grid shrink-0 gap-px', className)} style={style}>
                {cells}
            </span>
        );
    }
    // The width at which the glyph is exactly as tall as the box (the screens' overall aspect times
    // the height left after the row gaps, plus the column gaps), capped at the box width. Container
    // units read the box, so a caller may size the box without changing this.
    const aspect = (columns * screenWidth) / (rows * screenHeight);
    const style: CSSProperties = {
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        width: `min(100cqw, calc((100cqh - ${rows - 1}px) * ${aspect} + ${columns - 1}px))`
    };
    return (
        <span
            className={cn(
                '[container-type:size] flex h-glyph-box-h w-glyph-box-w shrink-0 items-center justify-center overflow-hidden',
                className
            )}
        >
            <span {...glyph} className="grid gap-px" style={style}>
                {cells}
            </span>
        </span>
    );
}

/** Marks the screens inside columns x0..x1 and rows y0..y1 (inclusive, zero-based) as selected. */
function footprint(x0: number, x1: number, y0: number, y1: number) {
    return (x: number, y: number): CellState =>
        x >= x0 && x <= x1 && y >= y0 && y <= y1 ? 'sel' : 'dim';
}

export { WallGlyph, footprint, type WallGeometry };
