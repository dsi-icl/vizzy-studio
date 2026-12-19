/** Why the server gave no controller grant (`$issueControllerPortalToken`). */
export type GrantRefusal = 'not-allowed' | 'taken' | 'unbound';

/** Why a Gallery's card gave up its wall: each says so in the room in its own words. */
export type WallLoss = 'not-allowed' | 'taken' | 'other-gallery';

export const WALL_LOSS_NOTICE: Record<WallLoss, string> = {
    // A role or scope refusal: nobody else is presenting, so nobody is blamed (finding 2a).
    'not-allowed': 'You can no longer present on this wall',
    taken: 'Someone else is presenting on this wall now.',
    // Flow review 12: another Gallery in the room loaded its project.
    'other-gallery': 'Loaded from another Gallery'
};

/**
 * What a refused grant means for the card asking: a loss when it may no longer present or another
 * session holds the wall, nothing when the wall is still its own or simply empty.
 */
export function grantLoss(refused: GrantRefusal, stillOurs: boolean): WallLoss | null {
    if (refused === 'not-allowed') return 'not-allowed';
    if (refused === 'taken' && !stillOurs) return 'taken';
    return null;
}

/**
 * Whether another session holds the wall (Studio, another Gallery's project): this card's Hold to
 * end and its Undo then leave the wall alone, because the server unbinds whatever is showing.
 */
export function heldElsewhere(
    wall: { boundProjectId?: string | null; boundSource?: string | null } | undefined,
    projectId: string
): boolean {
    return Boolean(
        wall?.boundProjectId &&
        !(wall.boundSource === 'gallery' && wall.boundProjectId === projectId)
    );
}
