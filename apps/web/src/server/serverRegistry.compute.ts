import type { ServerDocument } from './serverRegistry.types';

export const HEARTBEAT_INTERVAL_MS = 5_000;
export const STALE_AFTER_MS = 3 * HEARTBEAT_INTERVAL_MS;

export function isServerLive(server: Pick<ServerDocument, 'lastSeenAt'>, now: number): boolean {
    return server.lastSeenAt > now - STALE_AFTER_MS;
}

export function shouldFence(lastSuccessAt: number, now: number): boolean {
    return now - lastSuccessAt >= STALE_AFTER_MS;
}

export function pickLeastLoaded(servers: ServerDocument[]): ServerDocument | null {
    let best: ServerDocument | null = null;
    for (const candidate of servers) {
        if (!best) {
            best = candidate;
            continue;
        }
        if (candidate.peerCount < best.peerCount) best = candidate;
        else if (candidate.peerCount === best.peerCount && candidate.address < best.address)
            best = candidate;
    }
    return best;
}
