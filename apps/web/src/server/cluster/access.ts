import type { startCluster } from './runtime';
type Cluster = Awaited<ReturnType<typeof startCluster>>;
type Slot = { current?: Cluster; stop: () => Promise<void> };
export const singleton = process as NodeJS.Process & { __vizzyCluster?: Slot };
export function getCluster() {
    return singleton.__vizzyCluster?.current;
}

/**
 * Hold the gateway's cluster slot. A dev server reload evaluates the server modules again in
 * the same process, so an earlier slot runs code from before the reload: stop it and replace it.
 * `retired` settles once the earlier cluster has left, so its mesh port and registry entry are free.
 */
export function claimCluster(stop: () => Promise<void>) {
    const previous = singleton.__vizzyCluster;
    const slot: Slot = { stop };
    singleton.__vizzyCluster = slot;
    const retired = (previous?.stop() ?? Promise.resolve()).catch((error) =>
        console.warn('[Cluster] Earlier cluster did not stop cleanly', error)
    );
    return { slot, retired };
}
