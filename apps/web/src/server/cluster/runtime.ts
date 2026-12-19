import { randomUUID } from 'node:crypto';

import { buildInfo } from '~/lib/buildInfo';
import { createTileCache } from '~/lib/tileCache';

import { openMesh } from './mesh';
import { reportingPeers, wallScreenTotals, type WallPresence } from './presence';
import type { BusHooks } from './protocol';
import { clusterRegistry, type Member, type ClusterCollections } from './registry';

export async function startCluster(options: {
    db: ClusterCollections;
    node: string;
    secret: string;
    host: string;
    advertise: string;
    port: number;
    /** This gateway's walls: screens by position and device, and controllers (decision 95). */
    walls: () => Map<string, WallPresence>;
    changed: (projectId?: string) => void;
    interval?: number;
    bus?: BusHooks;
    /** Editor sessions open on this gateway; without it the gateway reports that it cannot count. */
    editors?: () => number;
    tileNamespace?: string;
}) {
    const interval = options.interval ?? 1000;
    const ttl = interval * 5;
    const boot = randomUUID();
    const registry = clusterRegistry(options.db, ttl);
    await registry.initialize();
    const mesh = await openMesh({ ...options, boot, timeout: ttl });
    const local = createTileCache();
    const tiles = mesh.tiles ?? {
        read: (
            key: string,
            load: () => Promise<Uint8Array<ArrayBuffer>>,
            priority: 'visible' | 'prefetch'
        ) => local(key, () => local.origin(load), priority),
        stats: () => ({
            ...local.stats(),
            peerAttempts: 0,
            peerHits: 0,
            peerBytes: 0,
            servedBytes: 0
        })
    };
    const identity = {
        _id: boot,
        node: options.node,
        // 6: the ping reports each wall's screens and controllers, not a screen count.
        protocol: 6,
        build: buildInfo.commitSha,
        draining: false,
        endpoint: 'ws://' + options.advertise + ':' + mesh.port + '/'
    };
    let members: Member[] = [];
    let monitors: Awaited<ReturnType<typeof registry.active>> = [];
    let lastSuccess = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let admitted = false;
    function readiness() {
        if (identity.draining || stopped) return 'draining';
        if (!lastSuccess || Date.now() - lastSuccess > ttl) return 'discovery';
        if (members.some((m) => m.protocol !== identity.protocol)) return 'incompatible';
        return admitted ? 'ready' : 'joining';
    }
    let ticking: Promise<void>;

    let reconciling: Promise<void> | undefined;
    async function refresh() {
        members = await registry.heartbeat({
            ...identity,
            metrics: {
                ...tiles.stats(),
                rssBytes: process.memoryUsage().rss,
                cpuMs: Math.round(
                    process.cpuUsage().user / 1000 + process.cpuUsage().system / 1000
                ),
                screens: [...wallScreenTotals(options.walls(), []).values()].reduce(
                    (sum, n) => sum + n,
                    0
                ),
                editors: options.editors?.() ?? null
            }
        });
        if (stopped) return;
        const walls = options.walls();
        mesh.sync(
            members.filter((m) => m.protocol === identity.protocol),
            walls
        );
        const counts = wallScreenTotals(
            walls,
            [...mesh.peers.values()].map((link) => link.walls)
        );
        const current = await registry.active();
        const owners = new Map(current.map((m) => [m._id, m]));
        // First consumer of fenced ownership is a diagnostic rollup per wall.
        // This never changes a live binding or the rendering path.
        const complete = members.every(
            (m) => m._id === boot || mesh.peers.get(m._id)?.rtt !== undefined
        );
        if (complete && !stopped && !identity.draining) {
            await Promise.all(
                [...counts].map(async ([wall, count]) => {
                    const owner = owners.get(wall) ?? (await registry.claim(wall, boot));
                    if (owner?.owner === boot)
                        await registry.publish(wall, boot, owner.epoch, count);
                })
            );
        }
        monitors = await registry.active();
        lastSuccess = Date.now();
        // Gate admission once. A crashed peer must not eject every surviving gateway.
        if (complete && members.some((m) => m._id === boot)) admitted = true;
        // A slow slide load must not delay the next membership heartbeat.
        if (!stopped && options.bus && !reconciling) {
            reconciling = options.bus
                .reconcile()
                .catch((error) => console.warn('[Cluster] Binding reconciliation failed', error))
                .finally(() => {
                    reconciling = undefined;
                });
        }
    }
    async function tick() {
        try {
            await refresh();
        } catch (error) {
            console.warn('[Cluster] Discovery refresh failed', error);
        } finally {
            if (!stopped)
                timer = setTimeout(() => {
                    ticking = tick();
                }, interval);
        }
    }
    ticking = tick();
    let onDrain: (() => void) | undefined;
    return {
        onDrain(fn?: () => void) {
            onDrain = fn;
        },
        boot,
        readiness,
        drain() {
            identity.draining = true;
            onDrain?.();
        },
        workspace: mesh.workspace,
        relay: mesh.relay.bind(mesh),
        tiles,
        remotePresence() {
            if (Date.now() - lastSuccess > ttl) return null;
            const others = members.filter((m) => m._id !== boot).map((m) => mesh.peers.get(m._id));
            if (others.some((link) => !link?.presence)) return null;
            return others.map((link) => ({ walls: link!.walls, ...link!.presence! }));
        },
        /** Peer wall reports to merge, skipping peers that have not reported (decision 95). */
        wallReports() {
            return reportingPeers(boot, members, mesh.peers, Date.now() - lastSuccess > ttl);
        },
        changed: (projectId?: string) => mesh.changed(projectId),
        status() {
            return {
                boot,
                readiness: readiness(),
                lastSuccess,
                stale: Date.now() - lastSuccess > ttl,
                members: members.map((m) => ({
                    boot: m._id,
                    node: m.node,
                    build: m.build ?? 'legacy',
                    protocol: m.protocol,
                    compatible: m.protocol === identity.protocol,
                    draining: !!m.draining,
                    seen: m.seen.getTime(),
                    metrics: m.metrics ?? null,
                    connected: m._id === boot || mesh.peers.has(m._id),
                    rtt: mesh.peers.get(m._id)?.rtt ?? null
                })),
                monitors: monitors.map((m) => ({
                    wall: m._id,
                    owner: m.owner,
                    epoch: m.epoch,
                    screens: m.screens
                }))
            };
        },
        async stop() {
            stopped = true;
            clearTimeout(timer);
            await ticking;
            await reconciling;
            await mesh.close();
            await registry.leave(boot);
        }
    };
}
