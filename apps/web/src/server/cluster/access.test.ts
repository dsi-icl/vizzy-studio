import { afterEach, expect, test } from 'bun:test';

import { processSlots } from '../processSlot';
import { claimCluster, clusterSlot, getCluster } from './access';

afterEach(() => {
    delete processSlots[clusterSlot];
});

test('a reloaded gateway replaces the cluster left by the earlier module evaluation', async () => {
    const stops: string[] = [];
    const earlier = claimCluster(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        stops.push('earlier');
    });
    const earlierCluster = { boot: 'earlier' } as never;
    earlier.slot.current = earlierCluster;
    await earlier.retired;
    expect(getCluster()).toBe(earlierCluster);

    const reloaded = claimCluster(async () => {
        stops.push('reloaded');
    });
    // The earlier cluster's code predates the reload: it must not keep serving.
    expect(getCluster()).toBeUndefined();
    await reloaded.retired;
    expect(stops).toEqual(['earlier']);
    const reloadedCluster = { boot: 'reloaded' } as never;
    reloaded.slot.current = reloadedCluster;
    expect(getCluster()).toBe(reloadedCluster);
});

test('a failed stop of the earlier cluster still lets the reloaded one start', async () => {
    claimCluster(() => Promise.reject(new Error('mesh already closed')));
    const reloaded = claimCluster(async () => {});
    await expect(reloaded.retired).resolves.toBeUndefined();
});
