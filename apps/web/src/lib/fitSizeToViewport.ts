export const MIN_LAYER_DIMENSION = 20;

export function fitSizeToViewport(
    width: number,
    height: number,
    viewportWidth: number,
    viewportHeight: number,
    marginRatio = 0.9
): { width: number; height: number } {
    const safeW = Math.max(MIN_LAYER_DIMENSION, width);
    const safeH = Math.max(MIN_LAYER_DIMENSION, height);
    const maxW = Math.max(1, viewportWidth * marginRatio);
    const maxH = Math.max(1, viewportHeight * marginRatio);
    const scale = Math.min(1, maxW / safeW, maxH / safeH);
    return {
        width: Math.max(MIN_LAYER_DIMENSION, Math.round(safeW * scale)),
        height: Math.max(MIN_LAYER_DIMENSION, Math.round(safeH * scale))
    };
}

/**
 * A new map or live element fills one screen, so it can be read and used at once,
 * shrunk only to fit the part of the wall in view.
 */
export function liveElementSize(
    screen: { screenWidth: number; screenHeight: number },
    viewport: { width: number; height: number }
): { width: number; height: number } {
    return fitSizeToViewport(
        screen.screenWidth,
        screen.screenHeight,
        viewport.width,
        viewport.height
    );
}

/**
 * Stretch a layer to the full wall width, keeping the source aspect ratio.
 * Vertically centred, except that a tall layer starts at y=0.
 */
export function fitSizeToWallWidth(
    sourceWidth: number,
    sourceHeight: number,
    wallWidth: number,
    wallHeight: number
): { width: number; height: number; cx: number; cy: number } {
    const height = Math.max(
        MIN_LAYER_DIMENSION,
        Math.round(wallWidth * (sourceHeight / sourceWidth))
    );
    const top = Math.max(0, (wallHeight - height) / 2);
    return { width: wallWidth, height, cx: wallWidth / 2, cy: top + height / 2 };
}
