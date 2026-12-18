import { rebootAcrossGateways } from './bus.control';

// Which walls a Gallery connection may bind, unbind or refresh.
// An administrator signed in on a Gallery may act on any wall. An enrolled
// Gallery device acts only on the wall it is assigned to; that assignment comes
// from the device record (bus.peers.ts), not from the client's ?w=.
type GalleryActor =
    | {
          user?: { role?: string };
          device?: { kind?: string; wallId?: string };
      }
    | undefined;

export type GalleryWallAction = 'bind_wall' | 'unbind_wall';

export function galleryMayActOnWall(
    auth: GalleryActor,
    action: GalleryWallAction,
    wallId: unknown
): boolean {
    if (auth?.user?.role === 'admin') return true;
    const device = auth?.device;
    if (device?.kind !== 'gallery') return false;
    return typeof wallId === 'string' && wallId.length > 0 && wallId === device.wallId;
}

/**
 * *Refresh* in the Gallery's device menu reloads the screens of the wall this Gallery drives, and
 * only that wall (decisions 21 and 94). The wall must be the one the Gallery is bound to, which
 * for an enrolled device is its assigned wall; an administrator signed in on a Gallery refreshes
 * that Gallery's wall too, never another. A Gallery bound to no wall refreshes nothing.
 */
export function galleryMayRefreshWall(
    meta: { specimen: string; wallId?: string; authContext?: GalleryActor },
    wallId: unknown
): wallId is string {
    if (meta.specimen !== 'gallery' || !meta.wallId || wallId !== meta.wallId) return false;
    if (meta.authContext?.user?.role === 'admin') return true;
    const device = meta.authContext?.device;
    return device?.kind === 'gallery' && device.wallId === wallId;
}

/**
 * Reload the Gallery's own wall: every screen of it on every gateway (decision 94). Returns how
 * many screens were sent the reload, or null when the Gallery may not refresh that wall.
 */
export function refreshGalleryWall(
    meta: Parameters<typeof galleryMayRefreshWall>[0],
    wallId: unknown,
    reboot = process.__REBOOT_WALL__,
    cluster?: Parameters<typeof rebootAcrossGateways>[3]
) {
    if (!reboot || !galleryMayRefreshWall(meta, wallId)) return null;
    return rebootAcrossGateways(reboot, wallId, undefined, cluster);
}
