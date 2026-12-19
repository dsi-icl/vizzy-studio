import { claimProcessSlot, processSlot } from '../processSlot';
import type { startCluster } from './runtime';
type Cluster = Awaited<ReturnType<typeof startCluster>>;
/** The process slot of the gateway's cluster. */
export const clusterSlot = '__vizzyCluster';
export function getCluster() {
    return processSlot<Cluster>(clusterSlot)?.current;
}

/**
 * Hold the gateway's cluster slot, replacing a cluster left by an earlier module evaluation.
 * `retired` settles once the earlier cluster has left, so its mesh port and registry entry are free.
 */
export function claimCluster(stop: () => Promise<void>) {
    return claimProcessSlot<Cluster>(clusterSlot, 'Cluster', stop);
}
