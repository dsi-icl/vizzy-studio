import { hostname } from 'node:os';

import { env } from '@repo/env';

import { allGalleries, wallsByWallId } from '~/lib/busState.state';
import type { GSMessage } from '~/lib/types';
import { collections, dbCol } from '~/server/collections';

import { singleton } from './access';
import { startCluster } from './runtime';
export { getCluster } from './access';

export function startGatewayCluster() {
    if (singleton.__vizzyCluster) return;
    const state: { current?: Awaited<ReturnType<typeof startCluster>> } = {};
    singleton.__vizzyCluster = state;
    let draining = false;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    if (process.platform !== 'win32')
        process.on('SIGUSR2', () => {
            draining = true;
            state.current?.drain();
        });
    const advertise = process.env.VIZZY_CLUSTER_HOST || hostname();
    const launch = async () => {
        try {
            await dbCol.walls.upgradeLegacyBindings();
            state.current = await startCluster({
                db: collections.cluster,
                tileNamespace:
                    process.env.VIZZY_S3_ENDPOINT &&
                    JSON.stringify([process.env.VIZZY_S3_ENDPOINT, process.env.VIZZY_S3_BUCKET]),
                bus: (await import('../bus/bus.replication')).busHooks,
                node: process.env.VIZZY_NODE_ID || advertise,
                advertise,
                host: process.env.VIZZY_CLUSTER_BIND || '0.0.0.0',
                port: Number(process.env.VIZZY_CLUSTER_PORT || 0),
                secret: process.env.VIZZY_CLUSTER_SECRET || env.SERVER_AUTH_SECRET,
                walls: () => new Map([...wallsByWallId].map(([wall, peers]) => [wall, peers.size])),
                changed(projectId) {
                    const payload = JSON.stringify({
                        type: 'projects_changed',
                        projectId
                    } satisfies GSMessage);
                    for (const entry of allGalleries) entry.peer.send(payload);
                }
            });
            if (draining) state.current.drain();
        } catch (error) {
            console.warn('[Cluster] Startup failed, retrying in 10 seconds', error);
            if (!stopped)
                retry = setTimeout(() => {
                    starting = launch();
                }, 10000).unref();
        }
    };
    let starting = launch();
    return async () => {
        stopped = draining = true;
        clearTimeout(retry);
        await starting;
        state.current?.drain();
        await state.current?.stop();
    };
}
