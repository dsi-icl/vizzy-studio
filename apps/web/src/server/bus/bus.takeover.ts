// Takeover requests (decisions 5, 25, 38, 93): Studio asks the room for a wall, the Gallery bound
// to it approves within a fixed 20 s, and the server owns the request from start to end. The
// requester's countdown is drawn from the server's expiry; *Cancel* withdraws the request here,
// and every Gallery of that wall, on any gateway, drops its prompt at once.
import { galleriesByWallId, markOutgoing, peers } from '~/lib/busState.state';
import type { GSMessage } from '~/lib/types';
import { getCluster } from '~/server/cluster/access';

export const BIND_OVERRIDE_TIMEOUT_MS = 20_000;

export interface PendingBindOverride {
    requestId: string;
    requesterPeerId: string;
    requesterEmail?: string;
    wallId: string;
    projectId: string;
    commitId: string;
    slideId: string;
    expiresAt: number;
    timer: ReturnType<typeof setTimeout>;
    revision: number;
}

export const pendingBindOverrides = new Map<string, PendingBindOverride>();
export const pendingBindOverrideByWall = new Map<string, string>();

export function clearPendingBindOverride(requestId: string): PendingBindOverride | null {
    const pending = pendingBindOverrides.get(requestId);
    if (!pending) return null;
    clearTimeout(pending.timer);
    pendingBindOverrides.delete(requestId);
    if (pendingBindOverrideByWall.get(pending.wallId) === requestId) {
        pendingBindOverrideByWall.delete(pending.wallId);
    }
    return pending;
}

/** The outcome goes to the requester and to every Gallery of the wall, here and on peers. */
export function sendBindOverrideResult(
    requesterPeerId: string,
    payload: Extract<GSMessage, { type: 'bind_override_result' }>
) {
    getCluster()?.relay({
        kind: 'approval',
        wallId: payload.wallId,
        payload: JSON.stringify(payload)
    });
    const raw = JSON.stringify(payload);
    const requester = peers.get(requesterPeerId);
    if (requester) {
        markOutgoing(1, 0);
        requester.peer.send(raw);
    }
    for (const gallery of galleriesByWallId.get(payload.wallId) ?? []) gallery.peer.send(raw);
}

/**
 * Tell the requester the room has been asked and when the request lapses. `now` is the server's
 * clock, so the requester can draw the time left without trusting its own clock.
 */
export function bindOverridePending(
    pending: Pick<PendingBindOverride, 'requestId' | 'wallId' | 'expiresAt'>,
    now = Date.now()
): Extract<GSMessage, { type: 'bind_override_pending' }> {
    return {
        type: 'bind_override_pending',
        requestId: pending.requestId,
        wallId: pending.wallId,
        expiresAt: pending.expiresAt,
        now
    };
}

/**
 * Withdraw a takeover request. Only the requester's own connection may withdraw it. The result
 * reaches the Gallery as `withdrawn`, which removes its prompt.
 */
export function withdrawBindOverride(requesterPeerId: string, requestId: string, wallId: string) {
    const pending = pendingBindOverrides.get(requestId);
    if (!pending || pending.requesterPeerId !== requesterPeerId || pending.wallId !== wallId)
        return false;
    clearPendingBindOverride(requestId);
    sendBindOverrideResult(requesterPeerId, {
        type: 'bind_override_result',
        requestId,
        wallId,
        allow: false,
        reason: 'withdrawn'
    });
    return true;
}
