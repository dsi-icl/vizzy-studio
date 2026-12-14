import { hostname } from 'node:os';

import { env } from '@repo/env';

import { peers } from '~/lib/busState.state';

import { collections } from './collections';
import {
    HEARTBEAT_INTERVAL_MS,
    pickLeastLoaded,
    shouldFence,
    STALE_AFTER_MS
} from './serverRegistry.compute';
import type { ServerDocument } from './serverRegistry.types';

let lastSuccessAt = Date.now();
let writeInFlight = false;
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

/**
 * True once this server has gone long enough without publishing a heartbeat that
 * the others will have written it off.
 */
export function isFenced(): boolean {
    return fenced;
}

export function onFenced(handler: () => void): void {
    fenceHandler = handler;
    if (fenced) handler();
}

/** Evaluated on every tick, not just after a write, so a permanently stuck write still fences. */
function evaluateFence(): void {
    if (fenced || !shouldFence(lastSuccessAt, Date.now())) return;
    fenced = true;
    console.error(
        `[ServerRegistry] ${getServerAddress()} has not published a heartbeat for ${STALE_AFTER_MS}ms and must assume it is considered dead`
    );
    fenceHandler?.();
}

async function writeHeartbeat(): Promise<void> {
    if (fenced || writeInFlight) return;
    writeInFlight = true;

    const address = getServerAddress();
    try {
        await collections.servers.updateOne(
            { address },
            { $set: { lastSeenAt: Date.now(), peerCount: peers.size, startedAt } },
            { upsert: true }
        );
        const downFor = Date.now() - lastSuccessAt;
        lastSuccessAt = Date.now();
        if (downFor >= HEARTBEAT_INTERVAL_MS * 2) {
            console.warn(`[ServerRegistry] Heartbeat for ${address} recovered after ${downFor}ms`);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(
            `[ServerRegistry] Heartbeat write failed for ${address} (last success ${Date.now() - lastSuccessAt}ms ago): ${message}`
        );
    } finally {
        writeInFlight = false;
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

export function startServerRegistry(): void {
    if (process.__SERVER_REGISTRY_INTERVAL__) clearInterval(process.__SERVER_REGISTRY_INTERVAL__);

    lastSuccessAt = Date.now();

    void collections.servers.createIndex({ address: 1 }, { unique: true }).catch((err) => {
        console.error('[ServerRegistry] Failed to create address index:', err);
    });
    void writeHeartbeat();

    process.__SERVER_REGISTRY_INTERVAL__ = setInterval(() => {
        evaluateFence();
        void writeHeartbeat();
    }, HEARTBEAT_INTERVAL_MS);

    console.log(
        `[ServerRegistry] Publishing heartbeat as ${getServerAddress()} every ${HEARTBEAT_INTERVAL_MS}ms`
    );
}
