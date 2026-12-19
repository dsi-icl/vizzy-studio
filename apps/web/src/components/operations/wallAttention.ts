import type { WallScreenCounts } from '~/server/cluster/presence';

export type AttentionItem = {
    id: string;
    level: 'error' | 'warn' | 'info';
    title: string;
    body: string;
    /** Where the person goes to act on it. */
    to?: { to: string; params?: Record<string, string>; search?: Record<string, string> };
    action?: string;
    /** Run the check again (programmable services). */
    recheck?: boolean;
};

type WallScreens = {
    wallId: string;
    name?: string | null;
    boundProjectId?: string | null;
    presenceUnknownSince?: number | null;
    screens: WallScreenCounts;
};

/**
 * A wall whose screens are not all connected, counted across the cluster (decision 95). While a
 * gateway has not reported, the count is only a lower bound, so no wall is called disconnected:
 * `partialCounts` says so once instead. The Facility filter and the attention list share this rule.
 */
export function wallAttention(wall: WallScreens): AttentionItem | null {
    const { total, connected, complete } = wall.screens;
    if (!complete || !total || connected >= total) return null;
    const name = wall.name || wall.wallId;
    const missing = total - connected;
    return {
        id: 'wall:' + wall.wallId,
        level: connected === 0 && wall.boundProjectId ? 'error' : 'warn',
        title:
            connected === 0
                ? `${name}: no screens connected`
                : `${name}: ${missing} ${missing === 1 ? 'screen' : 'screens'} not connected`,
        body: `${connected} of ${total} screens are connected.${wall.boundProjectId ? ' Something is showing on this wall.' : ''}`,
        to: { to: '/admin/walls/$wallId', params: { wallId: wall.wallId } },
        action: 'Investigate'
    };
}

/** One item while some gateway has not reported, instead of a guess for every wall. */
export function partialCounts(walls: readonly WallScreens[]): AttentionItem | null {
    if (walls.every((wall) => wall.screens.complete)) return null;
    return {
        id: 'walls:partial',
        level: 'warn',
        title: 'Screen counts are incomplete',
        body: 'A server has not reported its screens yet, so walls may have more connected than shown.',
        to: { to: '/admin/capacity' },
        action: 'Investigate'
    };
}

/**
 * A live binding kept only because a gateway's presence stayed unknown past the vacancy retries:
 * nobody may be using the wall. An operator checks it and releases it from the wall's page.
 */
export function heldAttention(wall: WallScreens): AttentionItem | null {
    if (!wall.presenceUnknownSince) return null;
    const name = wall.name || wall.wallId;
    return {
        id: 'wall-held:' + wall.wallId,
        level: 'warn',
        title: `Wall ${name} may be held: gateway presence unknown`,
        body: 'Its editors may have left, but a server has not reported since, so the wall was not released.',
        to: { to: '/admin/walls/$wallId', params: { wallId: wall.wallId } },
        action: 'Investigate'
    };
}
