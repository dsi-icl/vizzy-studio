// Which walls a Gallery connection may bind, unbind or reboot.
// An administrator signed in on a Gallery may act on any wall. An enrolled
// Gallery device acts only on the wall it is assigned to; that assignment comes
// from the device record (bus.peers.ts), not from the client's ?w=.
type GalleryActor =
    | {
          user?: { role?: string };
          device?: { kind?: string; wallId?: string };
      }
    | undefined;

export type GalleryWallAction = 'bind_wall' | 'unbind_wall' | 'reboot';

export function galleryMayActOnWall(
    auth: GalleryActor,
    action: GalleryWallAction,
    wallId: unknown
): boolean {
    if (auth?.user?.role === 'admin') return true;
    const device = auth?.device;
    if (device?.kind !== 'gallery') return false;
    // A Gallery reboot without a wall reaches nothing beyond its own scope.
    if (action === 'reboot' && (wallId === undefined || wallId === null || wallId === ''))
        return true;
    return typeof wallId === 'string' && wallId.length > 0 && wallId === device.wallId;
}
