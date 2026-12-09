/**
 * One row per running Vizzy server, keyed by the address the others reach it on.
 * Servers publish their own row on a timer so the rest of the cluster can tell
 * who is alive, where to reach them, and how loaded they are.
 */
export interface ServerDocument {
    /** host:port the other servers connect to */
    address: string;
    lastSeenAt: number;
    peerCount: number;
    startedAt: number;
}
