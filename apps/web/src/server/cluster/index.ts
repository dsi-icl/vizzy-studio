import { hostname } from 'node:os';

import { db } from '@repo/db';
import { RolesCollection } from '@repo/db/roles';
import { env } from '@repo/env';

import { allGalleries, controllersByWallId, wallsByWallId } from '~/lib/busState.state';
import type { GSMessage } from '~/lib/types';
import { collections, dbCol } from '~/server/collections';

import { claimCluster } from './access';
import { localWallPresence } from './presence';
import { startCluster } from './runtime';
export { getCluster } from './access';

export function startGatewayCluster() {
    let draining = false;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const onDrainSignal = () => {
        draining = true;
        state.current?.drain();
    };
    const stop = async () => {
        stopped = draining = true;
        clearTimeout(retry);
        clearInterval(policyTimer);
        process.off('SIGUSR2', onDrainSignal);
        await starting;
        state.current?.drain();
        await state.current?.stop();
    };
    const { slot: state, retired } = claimCluster(stop);
    if (process.platform !== 'win32') process.on('SIGUSR2', onDrainSignal);
    const advertise = process.env.VIZZY_CLUSTER_HOST || hostname();
    const roles = new RolesCollection(db);
    let policyTimer: ReturnType<typeof setInterval> | undefined;
    let checking = false;
    let revision = -1;
    async function refreshPolicy() {
        if (checking || stopped) return;
        checking = true;
        try {
            const next = await roles.revision();
            if (next !== revision) {
                await Promise.all([
                    process.__BUS_RECOMPUTE_AUTH_CONTEXT__?.({}),
                    process.__YJS_RECOMPUTE_AUTH_CONTEXT__?.({})
                ]);
                revision = next;
            }
        } catch {
            console.warn('[Cluster] Permission refresh will retry');
        } finally {
            checking = false;
        }
    }
    const launch = async () => {
        try {
            await retired;
            if (stopped) return;
            await roles.migrate();
            if (!policyTimer && !stopped)
                policyTimer = setInterval(() => void refreshPolicy(), 3000).unref();
            await dbCol.walls.upgradeLegacyBindings();
            const bus = (await import('../bus/bus.replication')).busHooks;
            state.current = await startCluster({
                db: collections.cluster,
                tileNamespace:
                    process.env.VIZZY_S3_ENDPOINT &&
                    JSON.stringify([process.env.VIZZY_S3_ENDPOINT, process.env.VIZZY_S3_BUCKET]),
                bus,
                // Before the Yjs route first loads, it has no connections to count.
                editors: () => bus.presence().editors.length + (process.__YJS_EDITORS__?.() ?? 0),
                node: process.env.VIZZY_NODE_ID || advertise,
                advertise,
                host: process.env.VIZZY_CLUSTER_BIND || '0.0.0.0',
                port: Number(process.env.VIZZY_CLUSTER_PORT || 0),
                secret: process.env.VIZZY_CLUSTER_SECRET || env.SERVER_AUTH_SECRET,
                walls: () => localWallPresence(wallsByWallId, controllersByWallId),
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
    return stop;
}
