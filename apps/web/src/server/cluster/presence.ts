// Which screens and controllers each wall has, across every gateway of the cluster (decision 95).
// Each gateway reports its own walls in the mesh ping; a wall's presence is the union of its own
// and every peer's report, so the Run page's counts and a wall page's screen map see screens and
// controllers wherever they are connected.
import { controllersByWallId, wallsByWallId, type PeerEntry } from '~/lib/busState.state';
import { z } from '~/lib/zod';

import { getCluster } from './access';

/** Screens one gateway reports for one wall in a ping; a sender reports at most this many. */
export const WALL_PRESENCE_SCREENS = 1024;

export const wallPresence = z.object({
    screens: z
        .array(
            z.object({
                col: z.number().int().nonnegative(),
                row: z.number().int().nonnegative(),
                deviceId: z.string().max(256).nullable()
            })
        )
        .max(WALL_PRESENCE_SCREENS),
    controllers: z.number().int().nonnegative()
});
export type WallPresence = z.infer<typeof wallPresence>;

/** This gateway's walls: the screens connected here, by position and device, and controllers. */
export function localWallPresence(
    walls: Map<string, Set<PeerEntry>>,
    controllers: Map<string, Set<PeerEntry>>,
    only?: string
) {
    const presence = new Map<string, WallPresence>();
    const ids = only !== undefined ? [only] : new Set([...walls.keys(), ...controllers.keys()]);
    for (const id of ids) {
        const screens = [...(walls.get(id) ?? [])].flatMap((entry) =>
            entry.meta.specimen === 'wall'
                ? [
                      {
                          col: entry.meta.col,
                          row: entry.meta.row,
                          deviceId: entry.meta.authContext?.device?.id ?? null
                      }
                  ]
                : []
        );
        const count = controllers.get(id)?.size ?? 0;
        if (screens.length || count)
            presence.set(id, {
                screens: screens.slice(0, WALL_PRESENCE_SCREENS),
                controllers: count
            });
    }
    return presence;
}

/**
 * One wall across the cluster: this gateway's report and every peer's. `complete` is false while
 * some peer has not reported yet, so counts may be low until it does.
 */
export function mergeWallPresence(
    wallId: string,
    local: Map<string, WallPresence>,
    remotes: { walls: Map<string, WallPresence> }[] | null
) {
    const reports = [local.get(wallId), ...(remotes ?? []).map((r) => r.walls.get(wallId))];
    return {
        screens: reports.flatMap((r) => r?.screens ?? []),
        controllers: reports.reduce((n, r) => n + (r?.controllers ?? 0), 0),
        complete: remotes !== null
    };
}

/** A wall's screens and controllers on every gateway, from this gateway's live state. */
export function clusterWallPresence(wallId: string) {
    const cluster = getCluster();
    return mergeWallPresence(
        wallId,
        localWallPresence(wallsByWallId, controllersByWallId, wallId),
        cluster ? cluster.remotePresence() : []
    );
}
