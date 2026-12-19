import { isDeepStrictEqual } from 'node:util';

import { broadcastToScopeRaw, broadcastToControllersByScopeRaw } from '~/lib/busState.broadcast';
import {
    editorsByScope,
    scopedState,
    scopeKeyToId,
    invalidateHydrateCache,
    registerActiveVideo,
    unregisterActiveVideo
} from '~/lib/busState.state';
import { markScopeDirty } from '~/lib/scopePersistence';
import { makeScopeLabel, type ScopeState, type Layer, type GSMessage } from '~/lib/types';

import { getCluster } from '../cluster/access';
import type { Relay } from '../cluster/protocol';
import { Canvas } from './canvas';

const docs = new WeakMap<ScopeState, Canvas>();
export const canvasFor = (scope: ScopeState) => docs.get(scope);
function address(scope: ScopeState) {
    const { projectId, commitId, slideId } = scope;
    return { projectId, commitId, slideId };
}
export function attachCanvas(scope: ScopeState, checkpoint?: string) {
    const doc = new Canvas(
        makeScopeLabel(scope.projectId, scope.commitId, scope.slideId),
        [...scope.layers.values()],
        checkpoint
    );
    docs.get(scope)?.doc.destroy();
    docs.set(scope, doc);
    doc.onDelta((bytes) =>
        getCluster()?.relay({
            kind: 'canvas',
            ...address(scope),
            snapshot: false,
            bytes: Buffer.from(bytes).toString('base64')
        })
    );
    getCluster()?.relay({ kind: 'canvas_request', ...address(scope) });
    return doc;
}
export function sendCanvas(scope: ScopeState, to?: string) {
    const doc = docs.get(scope);
    if (doc)
        getCluster()?.relay(
            { kind: 'canvas', ...address(scope), snapshot: true, bytes: doc.checkpoint() },
            to
        );
}
export function receiveCanvas(event: Extract<Relay, { kind: 'canvas' }>) {
    const id = scopeKeyToId.get(makeScopeLabel(event.projectId, event.commitId, event.slideId));
    if (id === undefined) return;
    const scope = scopedState.get(id);
    if (!scope || scope.retired) return;
    const canvas = docs.get(scope);
    if (!canvas) return;
    if (event.snapshot) canvas.merge(event.bytes);
    else canvas.receive(Buffer.from(event.bytes, 'base64'));
    if (projectCanvas(scope, id) && editorsByScope.get(id)?.size) markScopeDirty(scope);
}

// Only committed changes reach this path. Local video clocks and transient overlays
// belong to the rendering bus and never enter the authored document.
export function projectCanvas(scope: ScopeState, id: number, origin = 'editor:canvas_sync') {
    const canvas = docs.get(scope);
    if (!canvas) return;
    let changed = false;
    function publish(data: GSMessage) {
        changed = true;
        invalidateHydrateCache(id);
        const payload = JSON.stringify(data);
        broadcastToScopeRaw(id, payload);
        broadcastToControllersByScopeRaw(id, payload);
    }
    for (const numericId of scope.layers.keys()) {
        if (canvas.layers.has(String(numericId))) continue;
        scope.layers.delete(numericId);
        unregisterActiveVideo(numericId, id);
        publish({ type: 'delete_layer', origin, numericId });
    }
    for (const layer of canvas.project(scope.layers)) {
        const old = scope.layers.get(layer.numericId);
        if (isDeepStrictEqual(old, layer)) continue;
        scope.layers.set(layer.numericId, layer);
        if (layer.type === 'video' && layer.playback.status === 'playing')
            registerActiveVideo(layer.numericId, id, layer);
        else unregisterActiveVideo(layer.numericId, id);
        publish({
            type: 'upsert_layer',
            origin,
            layer,
            entityId: canvas.identity(layer.numericId)
        });
    }
    return changed;
}
export function storeLayer(
    scope: ScopeState,
    layer: Layer,
    editor?: object | string,
    gesture?: string,
    identity?: string
) {
    const doc = docs.get(scope);
    doc?.upsert(layer, editor, gesture, identity);
    scope.layers.set(layer.numericId, doc?.get(layer.numericId, layer) ?? layer);
}
