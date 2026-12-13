import type { startCluster } from './runtime';
type Cluster = Awaited<ReturnType<typeof startCluster>>;
export const singleton = process as NodeJS.Process & { __vizzyCluster?: { current?: Cluster } };
export function getCluster() {
    return singleton.__vizzyCluster?.current;
}
