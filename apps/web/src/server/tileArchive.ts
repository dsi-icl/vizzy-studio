import { Database } from 'bun:sqlite';
import { join } from 'node:path';

import { readImageTile } from '~/lib/serverAssetUtils';

export async function readArchiveTile(
    directory: string,
    { sourceId, z, x, y }: { sourceId: string; z: number; x: number; y: number },
    signal: AbortSignal
) {
    signal.throwIfAborted();
    if (
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(sourceId) ||
        ![z, x, y].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        z > 30 ||
        x >= 2 ** z ||
        y >= 2 ** z
    )
        throw Error('Invalid image tile');

    const bytes = archiveBytes(join(directory, sourceId + '.mbtiles'), z, x, y, 2097152);
    if (!bytes) throw Error('Tile unavailable');
    return readImageTile(
        new Response(bytes, { headers: { 'content-type': 'image/webp' } }),
        signal
    );
}

// The public API uses XYZ. MBTiles stores TMS rows counted from the bottom.
function archiveBytes(file: string, z: number, x: number, y: number, limit: number) {
    const db = new Database(file, { readonly: true });
    try {
        const row = db
            .query<{ data: Uint8Array | null }, [number, number, number, number]>(
                'SELECT CASE WHEN length(tile_data)<=? THEN tile_data END AS data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?'
            )
            .get(limit, z, x, 2 ** z - 1 - y);
        if (!row) return null;
        if (!row.data) throw Error('Tile exceeds read limit');
        return Buffer.from(row.data);
    } finally {
        db.close();
    }
}

export function vectorTile(file: string, z: number, x: number, y: number) {
    const bytes = archiveBytes(file, z, x, y, 8 * 1024 * 1024);
    if (!bytes) return new Response(null, { status: 204 });
    const headers = new Headers({
        'Content-Type': 'application/vnd.mapbox-vector-tile',
        'Cache-Control': 'private, max-age=3600, stale-while-revalidate=86400',
        'X-Content-Type-Options': 'nosniff'
    });
    if (bytes[0] === 31 && bytes[1] === 139) headers.set('Content-Encoding', 'gzip');
    return new Response(bytes, { headers });
}
