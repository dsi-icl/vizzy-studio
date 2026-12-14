import { env } from '@repo/env';

import { objectStore, tileKey } from '~/lib/assetStorage';
import { fetchImageTile, readImageTile } from '~/lib/serverAssetUtils';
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
            if (!env.IMAGE_MARTIN_URL) throw Error('Missing tile backend');
            const base = new URL(env.IMAGE_MARTIN_URL);
            if (!['http:', 'https:'].includes(base.protocol)) throw Error('Invalid Martin URL');
            base.pathname = `${base.pathname.replace(/\/$/, '')}/${tile.sourceId}/${tile.z}/${tile.x}/${tile.y}`;
            base.search = '';
            base.hash = '';
            return fetchImageTile(base, signal);
        },
        priority
    );
}
