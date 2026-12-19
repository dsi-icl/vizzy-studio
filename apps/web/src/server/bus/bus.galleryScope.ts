import { rebootAcrossGateways } from './bus.control';

// Which wall a Gallery connection may bind, unbind, refresh or answer a takeover for: only its
// own wall, and no role widens that (decisions 5 and 21, PLT-82). An enrolled Gallery device acts
// on the wall it is assigned to; that assignment comes from the device record (bus.peers.ts), not
// from the client's ?w=. An administrator signed in on a Gallery acts on that Gallery's wall.
type GalleryActor =
    | {
          user?: { role?: string };
          device?: { kind?: string; wallId?: string };
      }
    | undefined;

/**
 * The wall must be the one the Gallery is bound to, which for an enrolled device is its assigned
 * wall. A Gallery bound to no wall acts on nothing.
 */
export function galleryMayActOnWall(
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
    meta: Parameters<typeof galleryMayActOnWall>[0],
    wallId: unknown,
    reboot = process.__REBOOT_WALL__,
    cluster?: Parameters<typeof rebootAcrossGateways>[3]
) {
    if (!reboot || !galleryMayActOnWall(meta, wallId)) return null;
    return rebootAcrossGateways(reboot, wallId, undefined, cluster);
}
