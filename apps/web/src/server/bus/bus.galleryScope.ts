import { rebootAcrossGateways } from './bus.control';

// Which wall a Gallery connection may bind, unbind, refresh or answer a takeover for: only its
// own wall, and no role widens that (decisions 5 and 21, PLT-82). An enrolled Gallery device acts
// on the wall it is assigned to; that assignment comes from the device record (bus.peers.ts), not
// from the client's ?w=. An administrator signed in on a Gallery acts on that Gallery's wall.
type GalleryActor =
    | {
          user?: { role?: string | null };
          device?: { kind?: string; wallId?: string };
          portal?: unknown;
      }
    | undefined;
type WallActor = { specimen: string; wallId?: string; authContext?: GalleryActor };

/**
 * The wall must be the one the Gallery is bound to, which for an enrolled device is its assigned
 * wall. A Gallery bound to no wall acts on nothing.
 */
export function galleryMayActOnWall(meta: WallActor, wallId: unknown): wallId is string {
    if (meta.specimen !== 'gallery' || !meta.wallId || wallId !== meta.wallId) return false;
    if (meta.authContext?.user?.role === 'admin') return true;
    const device = meta.authContext?.device;
    return device?.kind === 'gallery' && device.wallId === wallId;
}

/**
 * The standalone controller's *Refresh* and *Hold to end* (decision 98) act on its own wall under
 * the Gallery's rule: an enrolled controller on the wall it is assigned to, or an administrator
 * signed in on a controller opened for that wall. A Gallery's embedded controller holds a portal
 * grant and acts on nothing here: its Gallery owns the presentation and ends or refreshes it.
 */
export function controllerMayActOnWall(meta: WallActor, wallId: unknown): wallId is string {
    if (meta.specimen !== 'controller' || !meta.wallId || wallId !== meta.wallId) return false;
    if (meta.authContext?.portal) return false;
    if (meta.authContext?.user?.role === 'admin') return true;
    const device = meta.authContext?.device;
    return device?.kind === 'controller' && device.wallId === wallId;
}

/** A Gallery or a standalone controller acting on its own wall (decisions 94 and 98). */
export function mayActOnOwnWall(meta: WallActor, wallId: unknown): wallId is string {
    return galleryMayActOnWall(meta, wallId) || controllerMayActOnWall(meta, wallId);
}

/**
 * Reload the screens of a Gallery's or standalone controller's own wall: every screen of it on
 * every gateway (decisions 94 and 98). Returns how many screens were sent the reload, or null
 * when the caller may not refresh that wall.
 */
export function refreshOwnWall(
    meta: WallActor,
    wallId: unknown,
    reboot = process.__REBOOT_WALL__,
    cluster?: Parameters<typeof rebootAcrossGateways>[3]
) {
    if (!reboot || !mayActOnOwnWall(meta, wallId)) return null;
    return rebootAcrossGateways(reboot, wallId, undefined, cluster);
}
