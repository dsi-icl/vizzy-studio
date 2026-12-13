import { env } from '@repo/env';
import { createFileRoute } from '@tanstack/react-router';

import { objectStore, tileKey } from '~/lib/assetStorage';
import { isImageTileInBounds, parseImageTilePath } from '~/lib/mediaUtils';
import { fetchImageTile, readImageTile } from '~/lib/serverAssetUtils';
import { createTileCache } from '~/lib/tileCache';
import { getCluster } from '~/server/cluster/access';
import { dbCol } from '~/server/collections';
import { authorizeAssetRead, resolveAssetAuthContext } from '~/server/projectAuthz';

const cachedTile = createTileCache();
// Only share the in-flight metadata lookup. Each request still checks its own
// credentials and the current wall/project permissions, even on a byte hit.
const pendingAssets = new Map<string, ReturnType<typeof dbCol.assets.findById>>();
function loadAsset(id: string) {
    const active = pendingAssets.get(id);
    if (active) return active;
    const result = dbCol.assets.findById(id).finally(() => pendingAssets.delete(id));
    pendingAssets.set(id, result);
    return result;
}
const notFound = () =>
    new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
const unavailable = () =>
    new Response('Tile temporarily unavailable', {
        status: 503,
        headers: { 'Cache-Control': 'no-store', 'Retry-After': '2' }
    });

export const Route = createFileRoute('/api/image-tiles/$')({
    server: {
        handlers: {
            GET: async ({ request, params, context }) => {
                const tile = parseImageTilePath(params._splat ?? '');
                if (!tile) return notFound();
                const asset = await loadAsset(tile.assetId);
                if (!asset?.deepZoom || !isImageTileInBounds(asset.deepZoom, tile))
                    return notFound();
                const auth = await resolveAssetAuthContext(request, context);
                const access = await authorizeAssetRead(asset, auth);
                if (!access.allowed) return notFound();
                // Every validation passes authorization again, including 304s. A
                // public project can become private and walls can be rebound/revoked.
                const headers = {
                    'Content-Type': 'image/webp',
                    'X-Content-Type-Options': 'nosniff',
                    'Cache-Control': access.public
                        ? 'public, max-age=0, must-revalidate'
                        : 'private, no-cache',
                    Vary: 'Cookie, Authorization',
                    ETag: `"${tile.sourceId}-${tile.z}-${tile.x}-${tile.y}"`
                };
                if (request.headers.get('if-none-match') === headers.ETag)
                    return new Response(null, { status: 304, headers });
                try {
                    const key = tileKey(tile);
                    const deadline = performance.now() + 10000;
                    const priority =
                        request.headers.get('x-vizzy-tile') === 'prefetch' ? 'prefetch' : 'visible';
                    const read = getCluster()?.tiles?.read ?? cachedTile;
                    const bytes = await read(
                        key,
                        async () => {
                            const remaining = Math.ceil(deadline - performance.now());
                            if (remaining <= 0) throw Error('Tile queue timeout');
                            const signal = AbortSignal.timeout(remaining);
                            const store = objectStore();
                            if (store)
                                return readImageTile(
                                    await store.read(key, undefined, signal),
                                    signal
                                );
                            if (!env.IMAGE_MARTIN_URL) throw Error('Missing tile backend');
                            const base = new URL(env.IMAGE_MARTIN_URL);
                            if (!['http:', 'https:'].includes(base.protocol))
                                throw Error('Invalid Martin URL');
                            base.pathname = `${base.pathname.replace(/\/$/, '')}/${tile.sourceId}/${tile.z}/${tile.x}/${tile.y}`;
                            base.search = '';
                            base.hash = '';
                            return fetchImageTile(base, signal);
                        },
                        priority
                    );
                    return new Response(bytes, { headers });
                } catch {
                    return unavailable();
                }
            }
        }
    }
});
