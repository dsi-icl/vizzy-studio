// Takeover requests (decisions 5, 24, 25, 38, 93): someone asks for a busy wall and the server
// owns the request from start to end. A Gallery presentation is the room's to give away: the
// wall's Galleries approve within a fixed 20 s. A signage loop is an operator's: the request waits
// up to 30 minutes for an operator (GAL-66, GAL-88). The requester's countdown is drawn from the
// server's expiry; *Cancel* withdraws the request here, and every Gallery of that wall, on any
// gateway, drops its prompt at once.
import { galleriesByWallId, galleryLeftAt, markOutgoing, peers } from '~/lib/busState.state';
import type { GSMessage } from '~/lib/types';
import { getCluster } from '~/server/cluster/access';

export const BIND_OVERRIDE_TIMEOUT_MS = 20_000;
/** Decision 24: a signage takeover request waits this long for an operator. Not a setting. */
export const OPERATOR_TAKEOVER_TIMEOUT_MS = 30 * 60_000;
/**
 * GAL-47: a wall's Gallery that left this recently still counts as the room. A kiosk reload or a
 * network blip reconnects within a few seconds; 15 s covers a slow kiosk reload plus the cluster's
 * presence staleness window (five 1 s ticks), and stays shorter than a room request's 20 s, so a
 * Gallery that is really gone stops holding takeovers well before a room request would lapse.
 */
export const GALLERY_RECONNECT_GRACE_MS = 15_000;

/** Walls with a Gallery on this gateway, or one that left within the grace. Reported to peers. */
export function galleryRoomWalls(now = Date.now()): string[] {
    const walls = new Set(galleriesByWallId.keys());
    for (const [wallId, leftAt] of galleryLeftAt) {
        if (now - leftAt < GALLERY_RECONNECT_GRACE_MS) walls.add(wallId);
        else galleryLeftAt.delete(wallId);
    }
    return [...walls];
}

/**
 * Whether the wall has a room to ask (GAL-47, GAL-48): a Gallery of it other than `except`
 * connected on any gateway, or one that left within the grace. Null when any gateway's presence
 * is unknown or incomplete, which callers count as a room (fails closed).
 */
export function roomPresence(wallId: string, except?: string, now = Date.now()): boolean | null {
    for (const gallery of galleriesByWallId.get(wallId) ?? [])
        if (gallery.peer.id !== except) return true;
    const leftAt = galleryLeftAt.get(wallId);
    if (leftAt !== undefined && now - leftAt < GALLERY_RECONNECT_GRACE_MS) return true;
    const cluster = getCluster();
    if (!cluster) return false;
    const remote = cluster.remotePresence();
    if (remote === null || !cluster.wallReports().complete) return null;
    return remote.some((presence) => presence.galleries.includes(wallId));
}

/** Who may grant the wall: the room's Galleries, or an operator for a signage wall. */
export type TakeoverApprover = 'room' | 'operator';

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
    approver: TakeoverApprover;
    /** What the wall shows once granted: Studio's live draft, or another Gallery's choice. */
    source: 'live' | 'gallery';
    /** The signage loop the takeover interrupts, to name it to the requester. */
    loopName?: string | null;
    /** The requester's name as the room sees it, never an email (GAL-40). */
    requesterName?: string | null;
    /** Runs once when the request settles, however it settles. */
    onClose?: () => void;
}

export const pendingBindOverrides = new Map<string, PendingBindOverride>();

/** This gateway's identity for requests it holds in memory: its cluster boot. */
const processBoot = crypto.randomUUID();
export function gatewayBoot() {
    return getCluster()?.status().boot ?? processBoot;
}

/**
 * Whether the gateway holding a request can still apply its answer: this gateway while it holds
 * the request, or a connected peer. A gateway that restarted lost the request with its memory.
 */
export function takeoverHolderLive(gateway: string, requestId: string) {
    if (gateway === gatewayBoot()) return pendingBindOverrides.has(requestId);
    const status = getCluster()?.status();
    return (
        !!status && !status.stale && status.members.some((m) => m.boot === gateway && m.connected)
    );
}
export const pendingBindOverrideByWall = new Map<string, string>();

export function clearPendingBindOverride(requestId: string): PendingBindOverride | null {
    const pending = pendingBindOverrides.get(requestId);
    if (!pending) return null;
    clearTimeout(pending.timer);
    pendingBindOverrides.delete(requestId);
    if (pendingBindOverrideByWall.get(pending.wallId) === requestId) {
        pendingBindOverrideByWall.delete(pending.wallId);
    }
    pending.onClose?.();
    return pending;
}

/**
 * The outcome goes to the requester and, for a request the room was asked, to every Gallery of
 * the wall, here and on peers. An operator's request never reaches the room (PD-45).
 */
export function sendBindOverrideResult(
    requesterPeerId: string,
    payload: Extract<GSMessage, { type: 'bind_override_result' }>,
    approver: TakeoverApprover = 'room'
) {
    const raw = JSON.stringify(payload);
    if (approver === 'room')
        getCluster()?.relay({ kind: 'approval', wallId: payload.wallId, payload: raw });
    const requester = peers.get(requesterPeerId);
    if (requester) {
        markOutgoing(1, 0);
        requester.peer.send(raw);
    }
    if (approver === 'room')
        for (const gallery of galleriesByWallId.get(payload.wallId) ?? [])
            if (gallery.peer.id !== requesterPeerId) gallery.peer.send(raw);
}

/**
 * Tell the requester the room has been asked and how long the request has left, so it counts
 * down from the message's arrival without trusting its own clock.
 */
export function bindOverridePending(
    pending: Pick<PendingBindOverride, 'requestId' | 'wallId' | 'expiresAt' | 'approver'> & {
        loopName?: string | null;
    },
    now = Date.now()
): Extract<GSMessage, { type: 'bind_override_pending' }> {
    return {
        type: 'bind_override_pending',
        requestId: pending.requestId,
        wallId: pending.wallId,
        remainingMs: Math.max(0, pending.expiresAt - now),
        approver: pending.approver,
        ...(pending.loopName ? { loopName: pending.loopName } : {})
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

type TakeoverRequest = Omit<
    PendingBindOverride,
    'requesterPeerId' | 'expiresAt' | 'timer' | 'approver' | 'onClose'
>;

/**
 * Register a request, start its lapse and tell the requester when it lapses. Returns the expiry,
 * or null, asking nobody, if the requester withdrew it while it was being checked.
 */
function openRequest(
    requesterPeerId: string,
    request: TakeoverRequest,
    approver: TakeoverApprover,
    timeoutMs: number,
    onClose?: () => void
) {
    if (bindRequestWithdrawn(request.requestId)) return null;
    // A newer request replaces an older one; its requester and the room are told at once.
    const existingRequestId = pendingBindOverrideByWall.get(request.wallId);
    const existing = existingRequestId && pendingBindOverrides.get(existingRequestId);
    if (existing)
        withdrawBindOverride(existing.requesterPeerId, existing.requestId, existing.wallId);

    const expiresAt = Date.now() + timeoutMs;
    const timer = setTimeout(() => {
        const pending = clearPendingBindOverride(request.requestId);
        if (!pending) return;
        // A lapsed signage request reaches only its requester; nothing shows in any room (PD-45).
        sendBindOverrideResult(
            pending.requesterPeerId,
            {
                type: 'bind_override_result',
                requestId: pending.requestId,
                wallId: pending.wallId,
                allow: false,
                reason: 'timeout'
            },
            pending.approver
        );
    }, timeoutMs);
    timer.unref?.();
    pendingBindOverrides.set(request.requestId, {
        ...request,
        requesterPeerId,
        expiresAt,
        timer,
        approver,
        onClose
    });
    pendingBindOverrideByWall.set(request.wallId, request.requestId);

    // The requester draws its countdown from this expiry, not from a local timer.
    const requester = peers.get(requesterPeerId);
    if (requester) {
        markOutgoing(1, 0);
        requester.peer.send(
            JSON.stringify(bindOverridePending({ ...request, approver, expiresAt }))
        );
    }
    return expiresAt;
}

/**
 * Ask the room: register the request, tell the requester when it lapses and prompt every Gallery
 * of the wall, here and on peers, but never the Gallery that asked (flow review #12). Returns
 * false, asking nobody, if the requester withdrew it while it was being checked.
 */
export function askTheRoom(
    requesterPeerId: string,
    request: TakeoverRequest,
    requesterName: string | null,
    timeoutMs = BIND_OVERRIDE_TIMEOUT_MS
) {
    const expiresAt = openRequest(
        requesterPeerId,
        { ...request, requesterName },
        'room',
        timeoutMs
    );
    if (expiresAt === null) return false;
    const pending = pendingBindOverrides.get(request.requestId)!;
    const prompt = JSON.stringify(roomPrompt(pending));
    getCluster()?.relay({ kind: 'approval', wallId: request.wallId, payload: prompt });
    for (const gallery of galleriesByWallId.get(request.wallId) ?? [])
        if (gallery.peer.id !== requesterPeerId) gallery.peer.send(prompt);
    return true;
}

function roomPrompt(
    pending: PendingBindOverride,
    now = Date.now()
): Extract<GSMessage, { type: 'bind_override_requested' }> {
    return {
        type: 'bind_override_requested',
        requestId: pending.requestId,
        wallId: pending.wallId,
        projectId: pending.projectId,
        commitId: pending.commitId,
        slideId: pending.slideId,
        remainingMs: Math.max(0, pending.expiresAt - now),
        source: pending.source,
        ...(pending.requesterName ? { requesterName: pending.requesterName } : {})
    };
}

/**
 * A Gallery that joins while its room is being asked is asked too, with the time still left: a
 * Gallery briefly away when the request came does not miss it (away Gallery).
 */
export function promptJoiningGallery(
    peer: { id: string; send: (raw: string) => void },
    wallId: string
) {
    const requestId = pendingBindOverrideByWall.get(wallId);
    const pending = requestId ? pendingBindOverrides.get(requestId) : undefined;
    if (!pending || pending.approver !== 'room' || pending.requesterPeerId === peer.id) return;
    peer.send(JSON.stringify(roomPrompt(pending)));
}

/**
 * Ask an operator for a signage wall (GAL-66, decision 5). The request waits 30 minutes
 * (decision 24); `onClose` runs once it settles, so its persisted copy leaves the queue.
 */
export function askOperators(
    requesterPeerId: string,
    request: TakeoverRequest,
    onClose: () => void,
    timeoutMs = OPERATOR_TAKEOVER_TIMEOUT_MS
) {
    return openRequest(requesterPeerId, request, 'operator', timeoutMs, onClose);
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
    sendBindOverrideResult(
        requesterPeerId,
        { type: 'bind_override_result', requestId, wallId, allow: false, reason: 'withdrawn' },
        pending.approver
    );
    return true;
}
