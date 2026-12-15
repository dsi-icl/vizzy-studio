import { join } from 'node:path';

import { objectStore, tileKey } from '~/lib/assetStorage';
import { readImageTile } from '~/lib/serverAssetUtils';
import { APP_DATA_DIR } from '~/lib/serverVariables';
import { createTileCache } from '~/lib/tileCache';
import { getCluster } from '~/server/cluster/access';
const cachedTile = createTileCache();
export function imageTileBytes(
    tile: Parameters<typeof tileKey>[0],
    priority: 'visible' | 'prefetch'
) {
    const key = tileKey(tile);
    const deadline = performance.now() + 10000;

    const read = getCluster()?.tiles?.read ?? cachedTile;
    return read(
        key,
        async () => {
            const remaining = Math.ceil(deadline - performance.now());
            if (remaining <= 0) throw Error('Tile queue timeout');
            const signal = AbortSignal.timeout(remaining);
            const store = objectStore();
            if (store) return readImageTile(await store.read(key, undefined, signal), signal);
            const { readArchiveTile } = await import('./tileArchive');
            return readArchiveTile(join(APP_DATA_DIR, 'image-tiles'), tile, signal);
        },
        priority
    );
}
