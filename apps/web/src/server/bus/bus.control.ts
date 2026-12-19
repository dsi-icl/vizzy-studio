import { randomUUID } from 'node:crypto';

import { getCluster } from '../cluster/access';
import type { Relay } from '../cluster/protocol';

const pending = new Map<string, (peer: string, count: number) => void>();
export async function rebootAcrossGateways(
    local: NonNullable<typeof process.__REBOOT_WALL__>,
    wallId: string,
    node?: { c: number; r: number },
    cluster = getCluster()
) {
    let sent = local(wallId, node);
    if (!cluster) return sent;
    const { members, boot } = cluster.status();
    const waiting = new Set(members.map((m) => m.boot));
    waiting.delete(boot);
    if (!waiting.size) return sent;
    const request = randomUUID();
    return new Promise<number>((resolve) => {
        const finish = () => {
            clearTimeout(timer);
            pending.delete(request);
            resolve(sent);
        };
        const timer = setTimeout(finish, 1500);
        pending.set(request, (peer, count) => {
            if (!waiting.delete(peer)) return;
            sent += count;
            if (!waiting.size) finish();
        });
        cluster.relay({ kind: 'wall_reboot', request, wallId, node });
    });
}
export function receiveControl(
    event: Extract<Relay, { kind: 'device_control' | 'wall_reboot' | 'wall_reboot_result' }>,
    from: string
) {
    switch (event.kind) {
        case 'device_control':
            if (event.action === 'disconnect')
                process.__DISCONNECT_DEVICE__?.(event.deviceId, true);
            else process.__REBOOT_DEVICE__?.(event.deviceId, event.publicKey, true);
            return;
        case 'wall_reboot_result':
            pending.get(event.request)?.(from, event.sent);
            return;
        case 'wall_reboot': {
            const sent = process.__REBOOT_WALL__?.(event.wallId, event.node) ?? 0;
            getCluster()?.relay({ kind: 'wall_reboot_result', request: event.request, sent }, from);
        }
    }
}
