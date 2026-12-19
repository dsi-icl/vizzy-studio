import type { ImageTileView, ImageTileIndex } from './imageTiles';

// Project the screen's motion into image coordinates. An unchanged linear
// transform is essential: do not extrapolate during zoom or rotation.
export function predictTileEdge(
    previous: ImageTileView,
    current: ImageTileView,
    indices: readonly ImageTileIndex[],
    image: { width: number; height: number; tiles: { tileSize: number } }
) {
    const [a, b, c, d, e, f] = current.matrix;
    if (
        !indices.length ||
        previous.pixelRatio !== current.pixelRatio ||
        previous.viewport.width !== current.viewport.width ||
        previous.viewport.height !== current.viewport.height ||
        previous.matrix.slice(0, 4).some((v, i) => v !== current.matrix[i])
    )
        return [];
    const u = current.viewport.x - previous.viewport.x + previous.matrix[4] - e;
    const v = current.viewport.y - previous.viewport.y + previous.matrix[5] - f;
    const det = a * d - b * c;
    if (Math.hypot(u, v) < 2 || Math.abs(det) < 1e-12) return [];
    const dx = (d * u - c * v) / det,
        dy = (a * v - b * u) / det;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const step = Math.sign(horizontal ? dx : dy);
    const { z } = indices[0];
    const span = image.tiles.tileSize * 2 ** -z;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > span) return [];
    const axis = horizontal ? 'x' : 'y';
    const across = horizontal ? 'y' : 'x';
    const edge = Math.max(...indices.map((t) => step * t[axis])) * step;
    const positions = indices.map((t) => t[across]);
    const center = (Math.min(...positions) + Math.max(...positions)) / 2;
    return indices
        .filter((t) => t[axis] === edge)
        .map((t) => ({ ...t, [axis]: edge + step }))
        .filter(
            (t) => t.x >= 0 && t.y >= 0 && t.x * span < image.width && t.y * span < image.height
        )
        .sort((l, r) => Math.abs(l[across] - center) - Math.abs(r[across] - center))
        .slice(0, 2);
}
