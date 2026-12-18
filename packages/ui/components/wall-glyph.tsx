import { cn } from '@repo/ui/lib/utils';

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
 * screen reads as portrait. `size` is the height in pixels of a screen `unit` pixels tall; pass the
 * tallest screen of the walls shown together as `unit` so their glyphs share one scale (by default
 * each wall is drawn at its own scale). `cell(x, y)` marks screens: `sel` (accent, a footprint),
 * `dim` (offline or outside), `on`. Lists keep glyphs in a fixed-width box so text never shifts.
 */
function WallGlyph({
    wall,
    size = 4,
    unit = wall.screenHeight,
    cell,
    label,
    className
}: {
    wall: WallGeometry;
    size?: number;
    unit?: number;
    cell?: (x: number, y: number) => CellState;
    label?: string;
    className?: string;
}) {
    const gap = 1;
    const cw = (wall.screenWidth / unit) * size;
    const ch = (wall.screenHeight / unit) * size;
    const width = wall.columns * cw + (wall.columns - 1) * gap;
    const height = wall.rows * ch + (wall.rows - 1) * gap;
    const cells = [];
    for (let y = 0; y < wall.rows; y++) {
        for (let x = 0; x < wall.columns; x++) {
            const state = cell ? cell(x, y) : 'on';
            cells.push(
                <rect
                    key={`${x}:${y}`}
                    x={x * (cw + gap)}
                    y={y * (ch + gap)}
                    width={cw}
                    height={ch}
                    className={
                        state === 'sel'
                            ? 'fill-accent'
                            : state === 'dim'
                              ? 'fill-line-3'
                              : 'fill-glyph'
                    }
                />
            );
        }
    }
    return (
        <svg
            data-slot="wall-glyph"
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={label ?? `${wall.columns} by ${wall.rows} screens`}
            className={cn('block shrink-0', className)}
        >
            {cells}
        </svg>
    );
}

/** Marks the screens inside columns x0..x1 and rows y0..y1 (inclusive, zero-based) as selected. */
function footprint(x0: number, x1: number, y0: number, y1: number) {
    return (x: number, y: number): CellState =>
        x >= x0 && x <= x1 && y >= y0 && y <= y1 ? 'sel' : 'dim';
}

export { WallGlyph, footprint, type WallGeometry };
