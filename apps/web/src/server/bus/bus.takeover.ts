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
 * Requests still being checked (permission, slide, binding reads) before the room is asked. A
 * withdrawal or disconnect in that window marks the entry; the handler checks it before it binds
 * or asks the room. Entries live only while their handler runs (`closeBindRequest` in its
 * `finally`), so the map holds at most the requests in flight.
 */
const openingBindRequests = new Map<
    string,
    { requesterPeerId: string; wallId: string; withdrawn: boolean }
>();

export function openBindRequest(requestId: string, requesterPeerId: string, wallId: string) {
    openingBindRequests.set(requestId, { requesterPeerId, wallId, withdrawn: false });
}

export function closeBindRequest(requestId: string) {
    openingBindRequests.delete(requestId);
}

export function bindRequestWithdrawn(requestId: string) {
    return openingBindRequests.get(requestId)?.withdrawn ?? false;
}

/**
 * Ask the room: register the request, tell the requester when it lapses and prompt every Gallery
 * of the wall, here and on peers. Returns false, asking nobody, if the requester withdrew it
 * while it was being checked.
 */
export function askTheRoom(
    requesterPeerId: string,
    request: Omit<PendingBindOverride, 'requesterPeerId' | 'expiresAt' | 'timer'>,
    requesterName: string | null,
    timeoutMs = BIND_OVERRIDE_TIMEOUT_MS
) {
    if (bindRequestWithdrawn(request.requestId)) return false;
    // A newer request replaces an older one; its requester and the room are told at once.
    const existingRequestId = pendingBindOverrideByWall.get(request.wallId);
    const existing = existingRequestId && pendingBindOverrides.get(existingRequestId);
    if (existing)
        withdrawBindOverride(existing.requesterPeerId, existing.requestId, existing.wallId);

    const expiresAt = Date.now() + timeoutMs;
    const timer = setTimeout(() => {
        const pending = clearPendingBindOverride(request.requestId);
        if (!pending) return;
        sendBindOverrideResult(pending.requesterPeerId, {
            type: 'bind_override_result',
            requestId: pending.requestId,
            wallId: pending.wallId,
            allow: false,
            reason: 'timeout'
        });
    }, timeoutMs);
    pendingBindOverrides.set(request.requestId, { ...request, requesterPeerId, expiresAt, timer });
    pendingBindOverrideByWall.set(request.wallId, request.requestId);

    // The requester draws its countdown from this expiry, not from a local timer.
    const requester = peers.get(requesterPeerId);
    if (requester) {
        markOutgoing(1, 0);
        requester.peer.send(JSON.stringify(bindOverridePending({ ...request, expiresAt })));
    }
    const prompt = JSON.stringify({
        type: 'bind_override_requested',
        requestId: request.requestId,
        wallId: request.wallId,
        projectId: request.projectId,
        commitId: request.commitId,
        slideId: request.slideId,
        expiresAt,
        ...(requesterName ? { requesterName } : {})
    } satisfies GSMessage);
    getCluster()?.relay({ kind: 'approval', wallId: request.wallId, payload: prompt });
    for (const gallery of galleriesByWallId.get(request.wallId) ?? []) gallery.peer.send(prompt);
    return true;
}

/** A requester that leaves withdraws every request it has, asked or still being checked. */
export function withdrawRequesterBindOverrides(requesterPeerId: string) {
    for (const [requestId, pending] of pendingBindOverrides)
        if (pending.requesterPeerId === requesterPeerId)
            withdrawBindOverride(requesterPeerId, requestId, pending.wallId);
    for (const opening of openingBindRequests.values())
        if (opening.requesterPeerId === requesterPeerId) opening.withdrawn = true;
}

/**
 * Withdraw a takeover request. Only the requester's own connection may withdraw it. The result
 * reaches the Gallery as `withdrawn`, which removes its prompt. A request still being checked is
 * marked so the room is never asked; only the requester hears of it.
 */
export function withdrawBindOverride(requesterPeerId: string, requestId: string, wallId: string) {
    const opening = openingBindRequests.get(requestId);
    if (
        !pendingBindOverrides.has(requestId) &&
        opening?.requesterPeerId === requesterPeerId &&
        opening.wallId === wallId
    ) {
        if (opening.withdrawn) return false;
        opening.withdrawn = true;
        const requester = peers.get(requesterPeerId);
        if (requester) {
            markOutgoing(1, 0);
            requester.peer.send(
                JSON.stringify({
                    type: 'bind_override_result',
                    requestId,
                    wallId,
                    allow: false,
                    reason: 'withdrawn'
                } satisfies GSMessage)
            );
        }
        return true;
    }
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
