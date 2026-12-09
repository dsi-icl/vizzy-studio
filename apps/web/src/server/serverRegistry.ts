import { hostname } from 'node:os';

import { env } from '@repo/env';

import { peers } from '~/lib/busState.state';

import { collections } from './collections';
import { HEARTBEAT_INTERVAL_MS, pickLeastLoaded, STALE_AFTER_MS } from './serverRegistry.compute';
import type { ServerDocument } from './serverRegistry.types';

const FENCE_AFTER_FAILURES = 3;

let consecutiveFailures = 0;
let fenced = false;
let fenceHandler: (() => void) | null = null;
const startedAt = Date.now();

/**
 * The hostname default only suits single-server deployments; a multi-server one
 * must set SERVER_ADDRESS to an address its siblings can route to.
 */
export function getServerAddress(): string {
    return env.SERVER_ADDRESS || `${hostname()}:${env.PORT}`;
}

/** True once we have repeatedly failed to publish our heartbeat. */
export function isFenced(): boolean {
    return fenced;
}

export function onFenced(handler: () => void): void {
    fenceHandler = handler;
    if (fenced) handler();
}

async function writeHeartbeat(): Promise<void> {
    const address = getServerAddress();
    try {
        await collections.servers.updateOne(
            { address },
            {
                $set: { lastSeenAt: Date.now(), peerCount: peers.size },
                $setOnInsert: { startedAt }
            },
            { upsert: true }
        );
        if (consecutiveFailures > 0) {
            console.warn(
                `[ServerRegistry] Heartbeat recovered for ${address} after ${consecutiveFailures} failure(s)`
            );
        }
        consecutiveFailures = 0;
    } catch (err) {
        consecutiveFailures++;
        const message = err instanceof Error ? err.message : String(err);
        console.error(
            `[ServerRegistry] Heartbeat write failed for ${address} (${consecutiveFailures}/${FENCE_AFTER_FAILURES}): ${message}`
        );
        if (consecutiveFailures >= FENCE_AFTER_FAILURES && !fenced) {
            fenced = true;
            console.error(
                `[ServerRegistry] ${address} can no longer publish its heartbeat and must assume it is considered dead`
            );
            fenceHandler?.();
        }
    }
}

export async function getLiveServers(): Promise<ServerDocument[]> {
    const cutoff = Date.now() - STALE_AFTER_MS;
    return collections.servers
        .find({ lastSeenAt: { $gt: cutoff } }, { projection: { _id: 0 } })
        .toArray();
}

export async function getLeastLoadedServer(): Promise<ServerDocument | null> {
    return pickLeastLoaded(await getLiveServers());
}

export async function startServerRegistry(): Promise<void> {
    try {
        await collections.servers.createIndex({ address: 1 }, { unique: true });
    } catch (err) {
        console.error('[ServerRegistry] Failed to create address index:', err);
    }

    if (process.__SERVER_REGISTRY_INTERVAL__) clearInterval(process.__SERVER_REGISTRY_INTERVAL__);
    await writeHeartbeat();
    process.__SERVER_REGISTRY_INTERVAL__ = setInterval(() => {
        void writeHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);

    console.log(
        `[ServerRegistry] Publishing heartbeat as ${getServerAddress()} every ${HEARTBEAT_INTERVAL_MS}ms`
    );
}
