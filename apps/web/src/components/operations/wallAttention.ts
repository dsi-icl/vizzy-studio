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
    screens: WallScreenCounts;
};

/**
 * A wall whose screens are not all connected, counted across the cluster (decision 95). While a
 * gateway has not reported, the count is a lower bound and says so rather than calling screens
 * disconnected. The Facility filter and this list use this one rule.
 */
export function wallAttention(wall: WallScreens): AttentionItem | null {
    const { total, connected, complete } = wall.screens;
    if (!total || connected >= total) return null;
    const name = wall.name || wall.wallId;
    const to = { to: '/admin/walls/$wallId', params: { wallId: wall.wallId } };
    if (!complete)
        return {
            id: 'wall:' + wall.wallId,
            level: 'warn',
            title: `${name}: ${connected}+ of ${total} screens connected so far`,
            body: 'A server has not reported yet, so more may be connected.',
            to,
            action: 'Investigate'
        };
    const missing = total - connected;
    return {
        id: 'wall:' + wall.wallId,
        level: connected === 0 && wall.boundProjectId ? 'error' : 'warn',
        title:
            connected === 0
                ? `${name}: no screens connected`
                : `${name}: ${missing} ${missing === 1 ? 'screen' : 'screens'} not connected`,
        body: `${connected} of ${total} screens are connected.${wall.boundProjectId ? ' Something is showing on this wall.' : ''}`,
        to,
        action: 'Investigate'
    };
}
