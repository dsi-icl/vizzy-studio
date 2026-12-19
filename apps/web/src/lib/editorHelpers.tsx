import type { StageLayout } from '@repo/db/schema';
import { Line, Rect } from 'react-konva';

export type StageGridLine = {
    key: string;
    points: [number, number, number, number];
};

export function getStageLogicalSize(layout: StageLayout) {
    return {
        width: layout.columns * layout.screenWidth,
        height: layout.rows * layout.screenHeight
    };
}

export function getStageGridLineSegments(layout: StageLayout): StageGridLine[] {
    const columns = Math.max(1, Math.trunc(layout.columns));
    const rows = Math.max(1, Math.trunc(layout.rows));
    const { width, height } = getStageLogicalSize({
        ...layout,
        columns,
        rows
    });
    const lines: StageGridLine[] = [];

    for (let column = 1; column < columns; column++) {
        const x = column * layout.screenWidth;
        lines.push({ key: `v-${column}`, points: [x, 0, x, height] });
    }

    for (let row = 1; row < rows; row++) {
        const y = row * layout.screenHeight;
        lines.push({ key: `h-${row}`, points: [0, y, width, y] });
    }

    return lines;
}

export function getStageGridLines(layout: StageLayout, strokeWidth = 1) {
    return getStageGridLineSegments(layout).map((line) => (
        <Line
            key={line.key}
            points={line.points}
            strokeWidth={strokeWidth}
            strokeScaleEnabled={false}
            listening={false}
            stroke="black"
        />
    ));
}

/**
 * The wall as it looks with nothing on it: black screens with their seams and
 * the slide edge drawn faintly, so an empty slide still shows where it is.
 * Over a built-in background, drawn beneath on its own stage, only the seams
 * and the edge: the background is the screens.
 */
export function getStageSurface(layout: StageLayout, { screens = true } = {}) {
    const { width, height } = getStageLogicalSize(layout);
    return [
        screens && (
            <Rect key="surface" width={width} height={height} fill="black" listening={false} />
        ),
        ...getStageGridLineSegments(layout).map((line) => (
            <Line
                key={line.key}
                points={line.points}
                strokeWidth={1}
                strokeScaleEnabled={false}
                listening={false}
                stroke="#52525b"
            />
        )),
        <Rect
            key="edge"
            width={width}
            height={height}
            stroke="#71717a"
            strokeWidth={1}
            strokeScaleEnabled={false}
            listening={false}
        />
    ];
}
