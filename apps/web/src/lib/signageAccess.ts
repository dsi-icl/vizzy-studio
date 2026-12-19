import { hasPermission, type Account } from './permissions';

/** Operators and administrators: every loop, where it plays and when (decision 4). */
export function managesAllSignage(user: Account | null | undefined): boolean {
    return hasPermission(user, 'signage.manage');
}

/** Editors and up build loops and show drafts; a Viewer does neither (PLT-10). */
function edits(user: Account | null | undefined): boolean {
    return hasPermission(user, 'projects.edit');
}

/**
 * Studio shows a draft on a wall only when that wall accepts drafts, an operator's per-wall
 * setting, and only for editors and up (PLT-10). No role bypasses the wall's setting (PLT-23,
 * PLT-84), and room approval still applies (decision 5).
 */
export function canBindWall(
    user: Account | null | undefined,
    wall: { allowLivePreview?: boolean | null } | null | undefined
): boolean {
    return wall?.allowLivePreview === true && edits(user);
}

export function canEditSlideshow(
    user: (Account & { email: string }) | null | undefined,
    slideshow: {
        createdBy: string;
        collaborators: readonly { email: string; role: 'viewer' | 'editor' }[];
    }
): boolean {
    if (!user || !edits(user)) return false;
    if (managesAllSignage(user)) return true;
    if (slideshow.createdBy === user.email) return true;
    return slideshow.collaborators.some(
        ({ email, role }) => email === user.email && role === 'editor'
    );
}

export function canManageSlideshow(
    user: (Account & { email: string }) | null | undefined,
    slideshow: { createdBy: string }
): boolean {
    if (!user || !edits(user)) return false;
    return slideshow.createdBy === user.email || managesAllSignage(user);
}
