/**
 * One room approval policy for every route to a busy wall (GAL-47, decision 5). It says whether a
 * request binds at once or waits for someone who may give the wall away, and why.
 */
export type RoomApproval =
    | { route: 'direct'; reason: 'idle' | 'own' | 'no_gallery' | 'room' }
    | { route: 'approve-in-room' }
    | { route: 'approve-by-operator' };

export interface WallForApproval {
    /** A signage loop targets the wall. */
    signage: boolean;
    /** The source of what the wall shows now, or null when it is idle. */
    holder: 'live' | 'gallery' | 'signage' | null;
    /** The request asks for what the wall already shows, or the requester already holds it. */
    ownedByRequester: boolean;
    /**
     * Whether a Gallery of the wall other than the requester is connected on any gateway; null
     * when the cluster cannot say, which counts as a Gallery in the room (fails closed).
     */
    otherGalleries: boolean | null;
    /**
     * The wall has a Gallery of its own, connected or not. A Gallery briefly away (reloading,
     * reconnecting) is still the room: its absence never makes a takeover direct.
     */
    hasGallery: boolean;
}

export function requiresRoomApproval(
    wall: WallForApproval,
    from: 'studio' | 'gallery'
): RoomApproval {
    if (wall.ownedByRequester) return { route: 'direct', reason: 'own' };
    const roomPresent = wall.otherGalleries !== false;
    if (from === 'gallery') {
        // The wall's own Gallery is the room. Another Gallery's presentation is still that
        // Gallery's to give away while it is there (flow review #12).
        if (wall.holder === 'gallery' && roomPresent) return { route: 'approve-in-room' };
        return { route: 'direct', reason: 'room' };
    }
    // Signage has nobody in the room to ask; an operator approves (GAL-66).
    if (wall.signage) return { route: 'approve-by-operator' };
    if (wall.holder === null) return { route: 'direct', reason: 'idle' };
    // A Gallery presentation is only the room's to give away, even while its Gallery reloads;
    // so is a wall whose own Gallery is briefly away (away Gallery).
    if (wall.holder === 'gallery' || roomPresent || wall.hasGallery)
        return { route: 'approve-in-room' };
    return { route: 'direct', reason: 'no_gallery' };
}
