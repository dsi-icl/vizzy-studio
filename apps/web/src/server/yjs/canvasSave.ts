import { randomUUID } from 'node:crypto';

import { saveScope } from '~/lib/busState.persistence';
import { scopedState } from '~/lib/busState.state';

import { getCluster } from '../cluster/access';
import type { Relay } from '../cluster/protocol';
import { sameGateways } from './saveMembership';

const pending = new Map<string, (peer: string, ok: boolean) => void>();

// Do not hold a local commit queue slot while waiting for other gateways.
// Two simultaneous manual saves must be able to checkpoint for each other.
export async function flushPeers(commitId: string) {
    if ((await process.__flushVizzyText?.(commitId)) === false) return false;
    const cluster = getCluster();
    if (!cluster) return true;
    const status = cluster.status();
    if (status.stale || status.readiness === 'incompatible') return false;
    const members = new Set(status.members.map((m) => m.boot));
    const peers = new Set(status.members.filter((m) => m.boot !== status.boot).map((m) => m.boot));
    if (!peers.size) return true;
    const request = randomUUID();
    return new Promise<boolean>((resolve) => {
        const finish = (ok: boolean) => {
            clearTimeout(timer);
            pending.delete(request);
            resolve(ok && sameGateways(members, cluster.status()));
        };
        const timer = setTimeout(() => finish(false), 6000);
        pending.set(request, (peer, ok) => {
            if (!peers.delete(peer)) return;
            if (!ok || !peers.size) finish(ok);
        });
        cluster.relay({ kind: 'canvas_flush', commitId, request });
    });
}

export async function receiveFlush(
    event: Extract<Relay, { kind: 'canvas_flush' | 'canvas_flushed' }>,
    from: string
) {
    if (event.kind === 'canvas_flushed') {
        pending.get(event.request)?.(from, event.ok);
        return;
    }
    const ok = await flushLocal(event.commitId);
    getCluster()?.relay({ kind: 'canvas_flushed', request: event.request, ok }, from);
}
export async function flushLocal(commitId: string) {
    if ((await process.__flushVizzyText?.(commitId)) === false) return false;
    let ok = true;
    try {
        for (const [id, s] of scopedState) {
            if (s.commitId !== commitId || !s.dirty || s.retired) continue;
            if (!(await saveScope(id, 'Checkpoint for remote save', true)).success) {
                ok = false;
                break;
            }
        }
    } catch {
        ok = false;
    }
    return (
        ok &&
        !Array.from(scopedState.values()).some(
            (s) => s.commitId === commitId && !s.retired && s.dirty
        )
    );
}
