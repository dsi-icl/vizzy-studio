import { hasPermission } from './permissions';
export function isGlobalManager(user: { role?: string | null } | null | undefined): boolean {
    return user?.role === 'admin' || user?.role === 'operator';
}

export function canBindWall(
    user: { role?: string | null } | null | undefined,
    wall: { allowLivePreview?: boolean | null } | null | undefined
): boolean {
    return wall?.allowLivePreview === true || isGlobalManager(user);
}

export function canEditSlideshow(
    user:
        | { email: string; role?: string | null; canManageSignage?: boolean | null }
        | null
        | undefined,
    slideshow: {
        createdBy: string;
        collaborators: readonly { email: string; role: 'viewer' | 'editor' }[];
    }
): boolean {
    if (!user) return false;
    if (isGlobalManager(user)) return true;
    if (!hasPermission(user, 'signage.manage')) return false;
    if (slideshow.createdBy === user.email) return true;
    return slideshow.collaborators.some(
        ({ email, role }) => email === user.email && role === 'editor'
    );
}

export function canManageSlideshow(
    user: { email: string; role?: string | null } | null | undefined,
    slideshow: { createdBy: string }
): boolean {
    if (!user) return false;
    return slideshow.createdBy === user.email || isGlobalManager(user);
}
