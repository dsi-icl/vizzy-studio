import { createFileRoute } from '@tanstack/react-router';

import { isImageTileInBounds, parseImageTilePath } from '~/lib/mediaUtils';
import { dbCol } from '~/server/collections';
import { imageTileBytes } from '~/server/imageTileBytes';
import { authorizeAssetRead, resolveAssetAuthContext } from '~/server/projectAuthz';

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
                const access = await authorizeAssetRead(asset, auth, 'tiles');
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
                    const bytes = await imageTileBytes(
                        tile,
                        request.headers.get('x-vizzy-tile') === 'prefetch' ? 'prefetch' : 'visible'
                    );
                    return new Response(bytes, { headers });
                } catch {
                    return unavailable();
                }
            }
        }
    }
});
