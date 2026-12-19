import {
    broadcastToControllersByWallRaw,
    broadcastToWallNodesRaw,
    broadcastToEditorsByCommit,
    notifyControllersByCommit,
    broadcastToEditorsRaw,
    clearActiveVideosForScope,
    deleteControllerTransientLayer,
    clearControllerTransientForWall,
    editorsByScope,
    encodeVideoSyncBinary,
    galleriesByWallId,
    getEditorHydratePayload,
    getWallHydratePayload,
    invalidateHydrateCache,
    registerActiveVideo,
    scopedState,
    scopeLabel,
    unregisterActiveVideo,
    upsertControllerTransientLayer,
    updateRuntimeStageLayout,
    updateProjectCustomRenderSettings,
    wallBindings,
    wallBindingSources,
    wallsByWallId,
    canSendNonCritical
} from '~/lib/busState';
import { applySlideList } from '~/lib/busState.persistence';
import { controllersByWallId, wallRevisions } from '~/lib/busState.state';
import { GSMessageSchema } from '~/lib/types';
import { WALL_MOVE } from '~/lib/wallMotion';
import { getCluster } from '~/server/cluster/access';
import type { BusHooks, Relay } from '~/server/cluster/protocol';
import { dbCol } from '~/server/collections';

import { canvasFor, receiveCanvas, sendCanvas } from '../yjs/canvasBridge';
import { receiveFlush } from '../yjs/canvasSave';
import {
    applyDecision,
    broadcastWallNodeCountToEditors,
    clusterWallCount,
    refreshBinding
} from './bus.binding';
import { receiveControl } from './bus.control';
import { relayScope } from './bus.relay';
import { galleryRoomWalls } from './bus.takeover';
import { orderPlayback } from './playbackOrder';

type Routed = Extract<Relay, { targets: unknown }>;

// Match both the durable address and the binding lifetime. A slide can be launched twice.
function deliver(event: Routed, from: string) {
    const targets: string[] = [];
    let id: number | undefined;
    for (const [wall, revision] of event.targets) {
        if (wallRevisions.get(wall) !== revision || wallBindingSources.get(wall) === 'signage')
            continue;
        const bound = wallBindings.get(wall);
        if (bound === undefined) continue;
        const scope = scopedState.get(bound);
        if (
            !scope ||
            scope.projectId !== event.projectId ||
            scope.commitId !== event.commitId ||
            scope.slideId !== event.slideId
        )
            continue;
        targets.push(wall);
        id = bound;
    }
    if (id === undefined) return;
    const scope = scopedState.get(id)!;
    if (event.kind === 'motion') {
        const bytes = Buffer.from(event.bytes, 'base64');
        if (bytes.length < 3 || bytes[0] !== 5 || bytes.length !== 3 + bytes.readUInt16LE(1) * 30)
            return;
        const trailer = event.trailer ? Buffer.from(event.trailer, 'base64') : undefined;
        const anchored =
            trailer?.length === 8 + 28 * bytes.readUInt16LE(1)
                ? Buffer.concat([bytes, trailer])
                : undefined;
        if (anchored) anchored[0] = WALL_MOVE;
        for (const wall of targets)
            for (const entry of wallsByWallId.get(wall) ?? []) {
                if (canSendNonCritical(entry.peer))
                    entry.peer.send(entry.anchoredMotion && anchored ? anchored : bytes);
            }
        return;
    }
    const data = GSMessageSchema.parse(JSON.parse(event.payload));
    if (event.kind === 'overlay') {
        for (const wall of targets) {
            if (data.type === 'upsert_layer') upsertControllerTransientLayer(wall, data.layer);
            else if (data.type === 'delete_layer')
                deleteControllerTransientLayer(wall, data.numericId);
            else return;
            broadcastToWallNodesRaw(wall, event.payload);
            broadcastToControllersByWallRaw(wall, event.payload);
        }
        return;
    }

    // Only the originating editor handles persistence and acknowledgements.
    // A replica refresh must never dirty a scope or dispatch a client command again.
    if (data.type === 'reboot') {
        for (const wall of targets) broadcastToWallNodesRaw(wall, event.payload);
        return;
    }
    if (data.type === 'video_sync') {
        const layer = scope.layers.get(data.numericId);
        if (layer?.type !== 'video') return;
        if (
            event.playbackOrder !== undefined &&
            !orderPlayback(scope, data.numericId, from, event.playbackOrder)
        )
            return;
        layer.playback = data.playback;
        if (layer.playback.status === 'playing') registerActiveVideo(layer.numericId, id, layer);
        else unregisterActiveVideo(layer.numericId, id);
        invalidateHydrateCache(id);
        const frame = encodeVideoSyncBinary([{ numericId: layer.numericId, ...data.playback }]);
        for (const wall of targets) {
            for (const entry of wallsByWallId.get(wall) ?? []) entry.peer.send(frame);
            broadcastToControllersByWallRaw(wall, event.payload);
        }
        broadcastToEditorsRaw(id, event.payload);
        return;
    }
    if (canvasFor(scope)) return;
    if (data.type === 'hydrate') {
        if (event.snapshot && (editorsByScope.get(id)?.size || scope.dirty)) return;
        clearActiveVideosForScope(id);
        scope.layers.clear();
        for (const layer of data.layers) {
            scope.layers.set(layer.numericId, layer);
            if (layer.type === 'video' && layer.playback.status === 'playing')
                registerActiveVideo(layer.numericId, id, layer);
        }
    } else if (data.type === 'upsert_layer') {
        const layer = data.layer;
        const old = scope.layers.get(layer.numericId);
        if (layer.type === 'video' && old?.type === 'video') layer.playback = old.playback;
        scope.layers.set(layer.numericId, layer);
        if (layer.type === 'video' && layer.playback.status === 'playing')
            registerActiveVideo(layer.numericId, id, layer);
        else unregisterActiveVideo(layer.numericId, id);
    } else if (data.type === 'delete_layer') {
        scope.layers.delete(data.numericId);
        unregisterActiveVideo(data.numericId, id);
    } else return;
    invalidateHydrateCache(id);
    for (const wall of targets) {
        if (data.type === 'hydrate' && !event.snapshot) clearControllerTransientForWall(wall);
        if (data.type === 'delete_layer') deleteControllerTransientLayer(wall, data.numericId);
        const payload = data.type === 'hydrate' ? getWallHydratePayload(id, wall) : event.payload;
        broadcastToWallNodesRaw(wall, payload);
        broadcastToControllersByWallRaw(wall, payload);
    }
    if (!event.snapshot) broadcastToEditorsRaw(id, event.payload);
}

async function receive(event: Relay, from: string) {
    switch (event.kind) {
        case 'device_control':
        case 'wall_reboot':
        case 'wall_reboot_result':
            return receiveControl(event, from);
        case 'canvas_flush':
        case 'canvas_flushed':
            return receiveFlush(event, from);
        case 'canvas_request': {
            for (const scope of scopedState.values())
                if (
                    !scope.retired &&
                    scope.projectId === event.projectId &&
                    scope.commitId === event.commitId &&
                    scope.slideId === event.slideId
                )
                    sendCanvas(scope, from);
            return;
        }
        case 'canvas':
            return receiveCanvas(event);
        case 'yjs':
            return (await import('../yjs/replication')).receiveYjs(event);
        case 'studio':
            return (await import('../workspace/studioBus')).deliverStudio(
                event.source,
                JSON.parse(event.payload)
            );
        case 'project_runtime': {
            const project = await dbCol.projects.findById(event.projectId);
            if (!project) return;
            if (event.stageId) {
                const stage = project.stages.find((s) => s.id === event.stageId);
                if (stage) updateRuntimeStageLayout(project.id, stage.id, stage.layout);
            } else
                updateProjectCustomRenderSettings(
                    project.id,
                    project.customRenderUrl || undefined,
                    project.customRenderCompat,
                    project.customRenderProxy
                );
            return;
        }
        case 'binding':
            return refreshBinding(event.wallId);
        case 'decision':
            return applyDecision(event);
        case 'approval': {
            const data = GSMessageSchema.parse(JSON.parse(event.payload));
            if (
                (data.type === 'bind_override_requested' || data.type === 'bind_override_result') &&
                data.wallId === event.wallId
            ) {
                for (const entry of galleriesByWallId.get(event.wallId) ?? [])
                    entry.peer.send(event.payload);
            }
            return;
        }
        case 'slides': {
            const data = GSMessageSchema.parse(JSON.parse(event.payload));
            if (data.type === 'slides_updated' && data.commitId === event.commitId) {
                if (data.revision !== undefined)
                    applySlideList(event.commitId, data.slides, data.revision);
                notifyControllersByCommit(event.commitId, event.payload);
                broadcastToEditorsByCommit(event.commitId, event.payload);
            }
            return;
        }
        case 'snapshot_request': {
            await refreshBinding(event.wallId, event.revision);
            const id = wallBindings.get(event.wallId);
            if (
                id !== undefined &&
                wallRevisions.get(event.wallId) === event.revision &&
                editorsByScope.get(id)?.size
            ) {
                const current = scopedState.get(id);
                if (current && canvasFor(current)) {
                    sendCanvas(current, from);
                    // The canvas intentionally excludes the running playback clock.
                    for (const layer of current.layers.values()) {
                        if (layer.type === 'video')
                            relayScope(
                                id,
                                JSON.stringify({
                                    type: 'video_sync',
                                    numericId: layer.numericId,
                                    playback: layer.playback
                                }),
                                event.wallId,
                                from
                            );
                    }
                } else relayScope(id, getEditorHydratePayload(id), event.wallId, from);
            }
            return;
        }
        default: {
            // A preview can be superseded during hydration. Durable deltas wait for the bind.
            const behind = event.targets.filter(
                ([wall, rev]) => (wallRevisions.get(wall) ?? 0) < rev
            );
            if (behind.length && event.kind !== 'motion') {
                await Promise.all(behind.map(([wall, rev]) => refreshBinding(wall, rev)));
            }
            deliver(event, from);
        }
    }
}

const pending = new Map<string, Promise<void>>();
const lastCounts = new Map<string, number>();
export const busHooks: BusHooks = {
    presence: () => ({
        editors: [...editorsByScope.keys()].map(scopeLabel),
        galleries: galleryRoomWalls()
    }),
    receive(event, from) {
        // Preserve order across async binding loads without queueing motion previews.
        const report = (error: unknown) => console.warn('[Cluster] Wall relay failed', error);
        if (
            event.kind === 'motion' ||
            event.kind === 'wall_reboot_result' ||
            event.kind === 'canvas_flushed' ||
            event.kind === 'device_control'
        ) {
            void receive(event, from).catch(report);
            return;
        }
        const job = (pending.get(from) ?? Promise.resolve())
            .then(() => receive(event, from))
            .catch(report);
        pending.set(from, job);
        void job.then(() => {
            if (pending.get(from) === job) pending.delete(from);
        });
    },
    ready(peer) {
        for (const scope of scopedState.values()) if (!scope.retired) sendCanvas(scope, peer);
        for (const [wallId, revision] of wallRevisions) {
            if (wallBindings.has(wallId) && wallBindingSources.get(wallId) !== 'signage') {
                getCluster()?.relay({ kind: 'snapshot_request', wallId, revision }, peer);
            }
        }
    },
    async reconcile() {
        for (const entries of controllersByWallId.values())
            for (const entry of entries) {
                const grant = entry.meta.authContext?.portal;
                if (grant?.expiresAt && grant.expiresAt <= Date.now())
                    entry.peer.close(1008, 'Portal grant expired');
            }
        const revisions = await dbCol.walls.listBindingRevisions();
        await Promise.all([
            ...revisions.map(({ wallId, bindingRevision }) =>
                refreshBinding(wallId, bindingRevision)
            ),
            ...[...wallRevisions.keys()]
                .filter((id) => !revisions.some((r) => r.wallId === id))
                .map((id) => refreshBinding(id))
        ]);
        const others = getCluster()?.remotePresence();
        if (!others) return;
        const walls = new Set([...lastCounts.keys(), ...wallsByWallId.keys()]);
        for (const remote of others) for (const id of remote.walls.keys()) walls.add(id);
        for (const wall of walls) {
            const count = clusterWallCount(wall);
            if (lastCounts.get(wall) !== count) broadcastWallNodeCountToEditors(wall);
            if (count) lastCounts.set(wall, count);
            else lastCounts.delete(wall);
        }
    }
};
