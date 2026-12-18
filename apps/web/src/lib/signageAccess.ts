import { hasPermission, type Account } from './permissions';

/** Operators and administrators: every loop, where it plays and when (decision 4). */
export function managesAllSignage(user: Account | null | undefined): boolean {
    return hasPermission(user, 'signage.manage');
}

function isStaff(user: { role?: string | null } | null | undefined): boolean {
    return user?.role === 'admin' || user?.role === 'operator';
}

export function canBindWall(
    user: { role?: string | null } | null | undefined,
    wall: { allowLivePreview?: boolean | null } | null | undefined
): boolean {
    return wall?.allowLivePreview === true || isStaff(user);
}

export function canEditSlideshow(
    user: (Account & { email: string }) | null | undefined,
    slideshow: {
        createdBy: string;
        collaborators: readonly { email: string; role: 'viewer' | 'editor' }[];
    }
): boolean {
    if (!user) return false;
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
    if (!user) return false;
    return slideshow.createdBy === user.email || managesAllSignage(user);
}
