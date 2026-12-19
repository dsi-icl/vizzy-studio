// Which screens and controllers each wall has, across every gateway of the cluster (decision 95).
// Each gateway reports its own walls in the mesh ping; a wall's presence is the union of its own
// and every peer's report, so the Run page's counts and a wall page's screen map see screens and
// controllers wherever they are connected.
import { controllersByWallId, wallsByWallId, type PeerEntry } from '~/lib/busState.state';
import { z } from '~/lib/zod';

import { getCluster } from './access';

/** Screens one gateway reports for one wall in a ping; a sender reports at most this many. */
export const WALL_PRESENCE_SCREENS = 1024;
/** Walls one gateway reports in a ping, and the longest wall id it carries. */
export const WALL_PRESENCE_WALLS = 1024;
export const WALL_ID_LENGTH = 256;

/**
 * The walls that fit in one ping: at most `WALL_PRESENCE_WALLS`, by id, and only ids within
 * `WALL_ID_LENGTH`. `truncated` tells peers this report leaves walls out, so their counts are
 * partial rather than the ping being refused and the link dropped.
 */
export function pingWalls(walls: Map<string, WallPresence>) {
    const fitting = [...walls]
        .filter(([id]) => id.length <= WALL_ID_LENGTH)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const reported = fitting.slice(0, WALL_PRESENCE_WALLS);
    return { walls: reported, truncated: reported.length < walls.size };
}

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

/** What one peer gateway reported last: its walls. */
export type PeerReport = { walls: Map<string, WallPresence> };

/**
 * The peers whose reports can be merged, and whether that is every peer. A registry member with
 * no report yet (still connecting, crashed, an old boot, or another protocol that this gateway
 * does not link to) is skipped, not allowed to hide the peers that did report; `complete` is
 * false so callers show the counts as partial and never act on them as final.
 */
export function reportingPeers<
    T extends { presence?: unknown; walls: Map<string, WallPresence>; wallsTruncated?: boolean }
>(self: string, members: { _id: string }[], links: Map<string, T>, stale: boolean) {
    const others = members.filter((m) => m._id !== self).map((m) => links.get(m._id));
    const reports = others.filter((link): link is T => !!link?.presence);
    // A peer whose report left walls out (more than one ping carries) also makes counts partial.
    const whole = reports.every((link) => !link.wallsTruncated);
    return { reports, complete: !stale && whole && reports.length === others.length };
}

/**
 * One wall across the cluster: this gateway's report and every peer report it has. `complete` is
 * false while some peer has not reported, so the counts may be low.
 */
export function mergeWallPresence(
    wallId: string,
    local: Map<string, WallPresence>,
    remotes: PeerReport[],
    complete: boolean
) {
    const reports = [local.get(wallId), ...remotes.map((r) => r.walls.get(wallId))];
    return {
        screens: reports.flatMap((r) => r?.screens ?? []),
        controllers: reports.reduce((n, r) => n + (r?.controllers ?? 0), 0),
        complete
    };
}

/**
 * How many screens a wall has connected: one per device, however many tabs or gateways report it.
 * A screen without a device (a browser not enrolled) counts on its own. Facility, Run and the
 * editors' wall counts all use this one count.
 */
export function distinctScreens<S extends { deviceId: string | null }>(screens: readonly S[]) {
    const seen = new Set<string>();
    return screens.filter((s) => {
        if (s.deviceId === null) return true;
        if (seen.has(s.deviceId)) return false;
        seen.add(s.deviceId);
        return true;
    });
}

/**
 * Each wall's connected screens across this gateway and its peers' reports, once per device: the
 * per-wall count a monitor publishes and Capacity shows.
 */
export function wallScreenTotals(
    local: ReadonlyMap<string, WallPresence>,
    peers: Iterable<ReadonlyMap<string, WallPresence>>
) {
    const screens = new Map<string, WallPresence['screens']>();
    for (const walls of [local, ...peers])
        for (const [wall, w] of walls)
            screens.set(wall, [...(screens.get(wall) ?? []), ...w.screens]);
    return new Map([...screens].map(([wall, list]) => [wall, distinctScreens(list).length]));
}

/** A wall is vacant only when every gateway has reported it has no screens. */
export function wallVacant(presence: { screens: unknown[]; complete: boolean }) {
    return presence.complete && presence.screens.length === 0;
}

/** A wall's screens and controllers on every gateway, from this gateway's live state. */
export function clusterWallPresence(wallId: string) {
    const peers = getCluster()?.wallReports() ?? { reports: [], complete: true };
    return mergeWallPresence(
        wallId,
        localWallPresence(wallsByWallId, controllersByWallId, wallId),
        peers.reports,
        peers.complete
    );
}

/**
 * One wall's screens for Facility, from its presence on every gateway (decision 95). `total` is the
 * wall's screen positions when it has a layout, else its enrolled screens. `connected` counts the
 * distinct devices enrolled on this wall that are connected (inside its layout, when it has one),
 * so a duplicated tab counts once. `waiting` counts connected screens not enrolled on this wall. While `complete` is false
 * a gateway has not reported, and `connected` and `waiting` may be low.
 */
export function wallScreenCounts(
    wallId: string,
    presence: {
        screens: { col: number; row: number; deviceId: string | null }[];
        complete: boolean;
    },
    layout: { columns: number; rows: number } | null | undefined,
    enrolled: number,
    assignedWallOf: ReadonlyMap<string, string>
) {
    const total = layout ? layout.columns * layout.rows : enrolled;
    let connected = 0;
    let waiting = 0;
    for (const screen of distinctScreens(presence.screens)) {
        if (!screen.deviceId || assignedWallOf.get(screen.deviceId) !== wallId) waiting++;
        else if (!layout || (screen.col < layout.columns && screen.row < layout.rows)) connected++;
    }
    return {
        total,
        connected,
        waiting,
        complete: presence.complete
    };
}
export type WallScreenCounts = ReturnType<typeof wallScreenCounts>;
