import {
    scopeWatchers,
    scopedState,
    wallBindings,
    wallBindingSources,
    wallRevisions
} from '~/lib/busState.state';
import { getCluster } from '~/server/cluster/access';
import type { Relay } from '~/server/cluster/protocol';

import { orderPlayback } from './playbackOrder';

// Numeric scope IDs never leave this process. Batch all matching walls in one frame.
export function relayScope(
    scopeId: number,
    payload: string | ArrayBuffer,
    wallId?: string,
    to?: string,
    trailer?: Uint8Array,
    playbackLayer?: number
) {
    const cluster = getCluster();
    const scope = scopedState.get(scopeId);
    if (!cluster || !scope) return;
    const targets: [string, number][] = [];
    for (const id of scopeWatchers.get(scopeId) ?? []) {
        const rev = wallRevisions.get(id);
        if (!rev || wallBindingSources.get(id) === 'signage' || (wallId && id !== wallId)) continue;
        targets.push([id, rev]);
    }
    if (!targets.length) return;
    const { projectId, commitId, slideId } = scope;
    const address = { projectId, commitId, slideId, targets };
    const event: Relay =
        typeof payload === 'string'
            ? wallId && !to
                ? { ...address, kind: 'overlay', payload }
                : {
                      ...address,
                      kind: 'scene',
                      payload,
                      snapshot: !!to,
                      playbackOrder:
                          playbackLayer === undefined
                              ? undefined
                              : orderPlayback(scope, playbackLayer, cluster.status().boot)?.counter
                  }
            : {
                  ...address,
                  kind: 'motion',
                  trailer: trailer && Buffer.from(trailer).toString('base64'),
                  bytes: Buffer.from(payload).toString('base64')
              };
    cluster.relay(event, to);
}

export function relayOverlay(wallId: string, payload: string) {
    const scopeId = wallBindings.get(wallId);
    if (scopeId !== undefined) relayScope(scopeId, payload, wallId);
}
