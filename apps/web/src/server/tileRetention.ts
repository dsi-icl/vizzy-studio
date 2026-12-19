import { Database } from 'bun:sqlite';
import { lstat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { ImageDeepZoomAsset } from '@repo/db/schema';

import { tileKey, type ObjectStore } from '../lib/assetStorage';

type Ready = Extract<ImageDeepZoomAsset, { status: 'ready' }>;
type Plan = {
    sourceId: string;
    levels: { columns: number; rows: number }[];
    count: number;
    directory: string | null;
};

export function pyramidPlan(
    id: string,
    job: unknown,
    current: unknown,
    pinned: unknown,
    store: ObjectStore | null,
    dataDir?: string
): Plan | undefined {
    if (!current && !pinned && !job) return;
    const image = ImageDeepZoomAsset.parse(current);
    if (
        image.status !== 'ready' ||
        job !== id ||
        image.tiles.sourceId !== 'img_' + id + '_v1' ||
        JSON.stringify(image) !== JSON.stringify(ImageDeepZoomAsset.parse(pinned))
    )
        throw Error('Unknown or changed tile source');
    const { sourceId, maxZoom, tileSize } = image.tiles;
    if (
        maxZoom > 30 ||
        maxZoom !==
            Math.max(0, Math.ceil(Math.log2(Math.max(image.width, image.height) / tileSize)))
    )
        throw Error('Invalid pyramid');
    if (!store && !dataDir) throw Error('Provide the worker data directory');
    const levels = grid(image);
    const count = levels.reduce((sum, v) => sum + v.columns * v.rows, 0);
    if (!Number.isSafeInteger(count) || count > 1000000)
        throw Error('Pyramid exceeds maintenance limit');
    return { sourceId, levels, count, directory: store ? null : resolve(dataDir!) };
}

function grid({ width, height, tiles: { tileSize, maxZoom } }: Ready) {
    return Array.from({ length: maxZoom + 1 }, (_, z) => {
        const span = tileSize * 2 ** (maxZoom - z);
        return { columns: Math.ceil(width / span), rows: Math.ceil(height / span) };
    });
}

// Generate only exact keys inside the verified immutable version. Never delete by prefix.
export async function maintainPyramid(
    plan: Plan,
    store: ObjectStore | null,
    operation: 'inspect' | 'resume' | 'remove'
) {
    const { sourceId, levels } = plan;
    if (store) {
        const batch: string[] = [];
        async function flush() {
            const results = await Promise.allSettled(
                batch.splice(0).map(async (key) => {
                    if (operation === 'remove') await store!.remove(key);
                    const size = await store!.size(key);
                    if (operation === 'remove') {
                        if (size !== null) throw Error('Tile removal incomplete');
                    } else if (size === null ? operation !== 'resume' : size < 12 || size > 2097152)
                        throw Error('Missing or invalid tile');
                })
            );
            for (const result of results) if (result.status === 'rejected') throw result.reason;
        }
        for (const [z, { columns, rows }] of levels.entries())
            for (let x = 0; x < columns; x++)
                for (let y = 0; y < rows; y++) {
                    batch.push(tileKey({ sourceId, z, x, y }));
                    if (batch.length === 8) await flush();
                }
        await flush();
        return;
    }
    const archive = join(plan.directory!, 'image-tiles', sourceId + '.mbtiles');
    const preview = join(plan.directory!, 'previews', sourceId + '.webp');
    for (const file of [archive, preview]) {
        const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error;
            return null;
        });
        if (!stat && (operation !== 'inspect' || file === preview)) continue;
        if (!stat?.isFile()) throw Error('Expected local tile file');
        if (operation === 'remove') await unlink(file);
        else if (file === archive) {
            const db = new Database(file, { readonly: true });
            try {
                const name = db
                    .query<{ value: string }, []>("SELECT value FROM metadata WHERE name='name'")
                    .get();
                if (name?.value !== sourceId) throw Error('Wrong tile archive');
                const coverage = db.query<{ n: number }, [number, number, number, number]>(
                    'SELECT count(*) AS n FROM tiles WHERE zoom_level=? AND tile_column>=0 AND tile_column<? AND tile_row>=? AND tile_row<? AND length(tile_data) BETWEEN 12 AND 2097152'
                );
                for (const [z, { columns, rows }] of levels.entries())
                    if (coverage.get(z, columns, 2 ** z - rows, 2 ** z)?.n !== columns * rows)
                        throw Error('Incomplete archive');
            } finally {
                db.close();
            }
        }
    }
}
