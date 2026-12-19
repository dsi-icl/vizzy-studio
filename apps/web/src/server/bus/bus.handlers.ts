import type { Peer } from 'crossws';

import {
    broadcastToControllersByScopeRaw,
    broadcastToControllersByWallRaw,
    broadcastToEditors,
    broadcastToEditorsByCommit,
    broadcastToEditorsRaw,
    broadcastToScope,
    broadcastToScopeRaw,
    broadcastToWallNodesRaw,
    broadcastToWallsRaw,
    clearActiveVideosForScope,
    clearControllerTransientForScope,
    deleteControllerTransientLayer,
    deleteControllerTransientLayerForScope,
    deleteYDocForLayer,
    EMPTY_HYDRATE,
    estimatePlaybackLeadMs,
    getEditorHydratePayload,
    getWallHydratePayload,
    hydrateWallNodes,
    internScope,
    invalidateHydrateCache,
    logPeerCounts,
    notifyControllersByCommit,
    peers,
    persistScopeNow,
    persistSlideMetadata,
    registerPeer,
    registerActiveVideo,
    saveScope,
    scopedState,
    sendJSON,
    sendVideoSyncToRelevantWalls,
    setEditorScope,
    unregisterActiveVideo,
    unregisterPeer,
    galleriesByWallId,
    signageBlankWalls,
    wallBindings,
    wallBindingSources,
    type PeerEntry
} from '~/lib/busState';
import { replaySlideHistory } from '~/lib/busState.persistence';
import {
    broadcastProjectContext,
    getOrLoadProjectContext,
    projectContextPayload,
    recordProjectColour
} from '~/lib/busState.projectContext';
import { wallRevisions } from '~/lib/busState.state';
import { changedFields, patchLayer } from '~/lib/canvasFields';
import { preserveImageDeepZoom } from '~/lib/mediaUtils';
import { validatePortalToken } from '~/lib/portalTokens';
import { markScopeDirty } from '~/lib/scopePersistence';
import { canBindWall } from '~/lib/signageAccess';
import { LayerSchema } from '~/lib/types';
import {
    GSMessageSchema,
    HelloSchema,
    makeScopeLabel,
    type GSMessage,
    type Layer
} from '~/lib/types';
import { logAuditDenied } from '~/server/audit';
import { getCluster } from '~/server/cluster/access';
import { collections, dbCol } from '~/server/collections';
import { ensureDeviceByPublicKey } from '~/server/devices';
import { resolveAuthContextFromRequest } from '~/server/requestAuthContext';

import { canvasFor, storeLayer, projectCanvas } from '../yjs/canvasBridge';
import { flushLocal, flushPeers } from '../yjs/canvasSave';
import { requiresRoomApproval } from './bus.approval';
import { editorProjectPermissions, enforceWsRateLimit } from './bus.authz';
import {
    applyDecision,
    type BindOutcome,
    galleryPresenters,
    performLiveBind,
    navigateBoundSlide,
    refreshBinding,
    refreshLivePrograms,
    releaseBinding,
    findWallForBind,
    isWallTargetedBySignage,
    resolveBoundSlideId,
    sendSlidesSnapshotToControllerPeer
} from './bus.binding';
import {
    clearPendingHelloAuth,
    issueHelloChallenge,
    pendingHelloAuthByPeer,
    verifyDeviceSignature
} from './bus.crypto';
import { refreshGalleryWall } from './bus.galleryScope';
import {
    completeHelloRegistration,
    handleEditorScopeVacated,
    registerEditorPeer
} from './bus.peers';
import { relayOverlay, relayScope } from './bus.relay';
import {
    askOperators,
    askTheRoom,
    bindRequestWithdrawn,
    closeBindRequest,
    openBindRequest,
    pendingBindOverrides,
    sendBindOverrideResult,
    withdrawBindOverride
} from './bus.takeover';
import {
    applyControllerTransientLayer,
    relayControllerTransientLayer
} from './bus.transientLayers';
import { classifyCreation, forgetCreation } from './layerCreation';
import { forgetPlayback } from './playbackOrder';

export interface HandlerCtx {
    entry: PeerEntry;
    data: Record<string, any>;
    scopeId: number | null;
    rawText: string;
}

export type Handler = (ctx: HandlerCtx) => void;

const historyTabs = new WeakMap<PeerEntry, string>();
function historyActor(entry: PeerEntry) {
    const email = entry.meta.authContext?.user?.email;
    return email ? email + '#' + (historyTabs.get(entry) ?? 'legacy') : undefined;
}
// Queue only while a new address is being claimed. A following property edit, save
// or undo from this tab must not outrun creation while Mongo acknowledges it.
const admissions = new WeakMap<PeerEntry, Promise<void>>();
export function dispatchOrdered(handler: Handler, ctx: HandlerCtx) {
    const { entry, data, scopeId } = ctx;
    const scope = entry.meta.specimen === 'editor' ? entry.meta.scope : undefined;
    if (!scope || scopeId !== scope.scopeId) return handler(ctx);
    const previous = admissions.get(entry);
    const request =
        data.type === 'upsert_layer' && typeof data.createRequestId === 'string'
            ? data.createRequestId
            : undefined;
    if (!previous && !request) return handler(ctx);
    const current = Promise.resolve(previous)
        .then(async () => {
            if (entry.meta.specimen !== 'editor' || entry.meta.scope !== scope) return;
            if (request) {
                let ok = false;
                try {
                    ok = await dbCol.commits.reserveLayerAddress(
                        scope.commitId,
                        scope.slideId,
                        data.layer?.numericId,
                        request
                    );
                } catch {
                    console.warn('[Bus] Layer address reservation unavailable');
                }
                if (entry.meta.specimen !== 'editor' || entry.meta.scope !== scope) return;
                if (!ok) {
                    sendJSON(entry.peer, {
                        type: 'layer_create_response',
                        createRequestId: request,
                        numericId: data.layer?.numericId,
                        success: false,
                        error: 'Could not reserve a layer address. Please retry the addition.'
                    });
                    return;
                }
            }
            handler(ctx);
        })
        .catch(() => console.error('[Bus] Queued editor command failed'))
        .finally(() => {
            if (admissions.get(entry) === current) admissions.delete(entry);
        });
    admissions.set(entry, current);
}
export const handlers = new Map<string, Handler>();

/**
 * Floor between two pointer relays from the same connection. Sits well under
 * the client's send interval so ordinary jitter is never mistaken for abuse.
 */
const POINTER_RELAY_FLOOR_MS = 50;

function clearPlaybackCommand(scopeId: number, numericId: number) {
    forgetPlayback(scopedState.get(scopeId), numericId);
}

// ── Handler registrations ───────────────────────────────────────────────────

handlers.set('rehydrate_please', ({ entry }) => {
    const { meta } = entry;

    if (meta.specimen === 'editor') {
        if (!meta.scope) {
            entry.peer.send(EMPTY_HYDRATE);
            return;
        }
        entry.peer.send(getEditorHydratePayload(meta.scope.scopeId));
    } else if (meta.specimen === 'wall') {
        const boundScope = wallBindings.get(meta.wallId);
        entry.peer.send(
            boundScope !== undefined && !signageBlankWalls.has(meta.wallId)
                ? getWallHydratePayload(boundScope, meta.wallId)
                : EMPTY_HYDRATE
        );
    } else if (meta.specimen === 'controller') {
        const boundScope = wallBindings.get(meta.wallId);
        entry.peer.send(
            boundScope !== undefined && !signageBlankWalls.has(meta.wallId)
                ? getWallHydratePayload(boundScope, meta.wallId)
                : EMPTY_HYDRATE
        );
        if (boundScope !== undefined && !signageBlankWalls.has(meta.wallId)) {
            const scope = scopedState.get(boundScope);
            if (scope?.commitId) {
                void sendSlidesSnapshotToControllerPeer(entry.peer, scope.commitId);
            }
        }
    }
});

handlers.set('clear_stage', ({ entry, scopeId }) => {
    if (scopeId === null) return;
    const scope = scopedState.get(scopeId);
    if (scope) {
        for (const numericId of scope.layers.keys()) {
            clearPlaybackCommand(scopeId, numericId);
        }
        forgetCreation(scope.layers);
        canvasFor(scope)?.replace([]);
        scope.layers.clear();
        markScopeDirty(scope);
    }
    clearActiveVideosForScope(scopeId);
    clearControllerTransientForScope(scopeId);
    // clearLayerNodesForScope(scopeId);
    invalidateHydrateCache(scopeId);
    const clearPayload = { type: 'hydrate', layers: [] } satisfies GSMessage;
    broadcastToScope(scopeId, clearPayload, entry);
    if (!scope || !canvasFor(scope)) relayScope(scopeId, JSON.stringify(clearPayload));
    broadcastToControllersByScopeRaw(scopeId, JSON.stringify(clearPayload));
});

handlers.set('transform_history', ({ entry, data, scopeId }) => {
    const editor = entry.meta.specimen === 'editor' ? entry.meta.scope : undefined;
    if (
        !editor ||
        editor.scopeId !== scopeId ||
        editor.projectId !== data.projectId ||
        editor.commitId !== data.commitId ||
        editor.slideId !== data.slideId ||
        (data.direction !== 'undo' && data.direction !== 'redo')
    )
        return;
    const scope = scopedState.get(editor.scopeId);
    if (!scope) return;
    if (data.target === 'slides') {
        const email = historyActor(entry);
        const commitId = editor.commitId;
        const notice = (reason: 'empty' | 'conflict') =>
            sendJSON(entry.peer, { type: 'transform_history_notice', reason });
        void (async () => {
            if (!email || !(await flushPeers(commitId)) || !(await flushLocal(commitId)))
                return notice('conflict');
            const result = await replaySlideHistory(commitId, email, data.direction);
            if (typeof result === 'string') return notice(result);
            const payload = JSON.stringify({
                type: 'slides_updated',
                commitId,
                slides: result.slides,
                revision: result.revision
            });
            broadcastToEditorsByCommit(commitId, payload);
            notifyControllersByCommit(commitId, payload);
            getCluster()?.relay({ kind: 'slides', commitId, payload });
            refreshProgramBindings(commitId, result.changedPrograms);
        })().catch(() => notice('conflict'));
        return;
    }
    if (scope.retired) return;
    const layer =
        canvasFor(scope)?.replay(historyActor(entry) ?? editor, data.direction) ?? 'empty';
    if (typeof layer === 'string') {
        if (layer === 'conflict') markScopeDirty(scope);
        sendJSON(entry.peer, { type: 'transform_history_notice', reason: layer });
        return;
    }
    markScopeDirty(scope);
    projectCanvas(scope, editor.scopeId, 'editor:transform_' + data.direction);
});

handlers.set('upsert_layer', ({ entry, data, scopeId, rawText }) => {
    let layer = data.layer;
    if (typeof layer?.numericId !== 'number') return;

    const isControllerTransientUpsert =
        data.origin === 'controller:add_line_layer' ||
        data.origin === 'controller:erase_line_layer';
    let relayPayload = rawText;

    if (scopeId !== null) {
        const scope = scopedState.get(scopeId);
        if (scope) {
            if (isControllerTransientUpsert) {
                // Controller drawings are transient wall overlays: no DB persistence and no editor fanout.
                if (entry.meta.specimen !== 'controller') return;
                applyControllerTransientLayer({
                    wallId: entry.meta.wallId,
                    layer,
                    origin: data.origin,
                    rawText: relayPayload,
                    exclude: entry
                });
                return;
            } else {
                const createRequestId =
                    typeof data.createRequestId === 'string' ? data.createRequestId : null;
                const numericId = layer.numericId;
                if (
                    scope.retired ||
                    (data.entityId && canvasFor(scope)?.identity(numericId) !== data.entityId)
                ) {
                    entry.peer.send(getEditorHydratePayload(scopeId));
                    return;
                }
                if (createRequestId) {
                    const action =
                        canvasFor(scope)?.identity(numericId) === createRequestId
                            ? 'retry'
                            : !scope.layers.has(numericId) && canvasFor(scope)?.reserved(numericId)
                              ? 'conflict'
                              : classifyCreation(scope.layers, numericId, createRequestId);
                    if (action === 'conflict') {
                        sendJSON(entry.peer, {
                            type: 'layer_create_response',
                            createRequestId,
                            numericId,
                            success: false,
                            error: 'Another layer already uses this ID. Reloading the slide. Please retry your addition.'
                        });
                        return;
                    }
                    if (action === 'retry') {
                        // Confirm durability without replaying the possibly stale layer payload.
                        persistScopeNow(scopeId, 'Confirm layer creation', (result) => {
                            sendJSON(entry.peer, {
                                type: 'layer_create_response',
                                createRequestId,
                                numericId,
                                entityId: canvasFor(scope)?.identity(numericId),
                                success: result.success,
                                error: result.error
                            });
                        });
                        return;
                    }
                }
                const current = scope.layers.get(numericId);
                if (!current && canvasFor(scope) && !createRequestId) {
                    entry.peer.send(getEditorHydratePayload(scopeId));
                    return;
                }
                if (!createRequestId && Array.isArray(data.fields)) {
                    if (!current || current.type !== layer.type) {
                        entry.peer.send(getEditorHydratePayload(scopeId));
                        return;
                    }
                    const result = LayerSchema.safeParse(patchLayer(current, layer, data.fields));
                    if (!result.success) {
                        entry.peer.send(getEditorHydratePayload(scopeId));
                        return;
                    }
                    const corrected = changedFields(layer, result.data).length > 0;
                    layer = result.data;
                    if (corrected)
                        sendJSON(entry.peer, {
                            type: 'upsert_layer',
                            origin: 'editor:canvas_sync',
                            layer
                        });
                    relayPayload = JSON.stringify({
                        type: 'upsert_layer',
                        origin: data.origin,
                        layer
                    });
                }
                const resourceLayer = preserveImageDeepZoom(
                    scope.layers.get(layer.numericId),
                    layer
                );
                if (resourceLayer !== layer) {
                    layer = resourceLayer;
                    relayPayload = JSON.stringify({ ...data, layer });
                }
                // Playback timeline is authoritative via video_play/pause/seek handlers.
                // Generic upsert_layer must never override live playback state.
                if (layer.type === 'video') {
                    const existing = scope.layers.get(layer.numericId);
                    if (existing?.type === 'video' && existing.playback) {
                        layer = { ...layer, playback: existing.playback };
                        relayPayload = JSON.stringify({ ...data, layer });
                    } else if (!layer.playback) {
                        layer = {
                            ...layer,
                            playback: {
                                status: 'paused',
                                anchorMediaTime: 0,
                                anchorServerTime: 0
                            }
                        };
                        relayPayload = JSON.stringify({ ...data, layer });
                    }
                }
                const isNewLayer = !scope.layers.has(layer.numericId);
                storeLayer(
                    scope,
                    layer,
                    entry.meta.specimen === 'editor'
                        ? (historyActor(entry) ?? entry.meta.scope)
                        : undefined,
                    typeof data.gesture === 'string' && data.gesture.length <= 36
                        ? data.gesture
                        : undefined,
                    createRequestId ?? undefined
                );
                markScopeDirty(scope);
                invalidateHydrateCache(scopeId);
                if (isNewLayer)
                    relayPayload = JSON.stringify({
                        ...data,
                        layer,
                        entityId: canvasFor(scope)?.identity(numericId)
                    });
                // Persist additions immediately so rich text can open before the next checkpoint.

                if (isNewLayer) {
                    const canvas = canvasFor(scope);
                    const identity = canvas?.identity(numericId);
                    persistScopeNow(scopeId, 'Layer added', (result) => {
                        if (canvas && canvas.identity(numericId) !== identity) {
                            if (createRequestId)
                                sendJSON(entry.peer, {
                                    type: 'layer_create_response',
                                    createRequestId,
                                    numericId,
                                    success: false,
                                    error: 'The layer ID changed during creation. Reload and retry.'
                                });
                            return;
                        }
                        if (!createRequestId) return;
                        sendJSON(entry.peer, {
                            type: 'layer_create_response',
                            createRequestId,
                            numericId,
                            entityId: canvasFor(scope)?.identity(numericId),
                            success: result.success,
                            error: result.error
                        });
                    });
                }
            }
        }
        // recomputeLayerNodes(layer.numericId, layer, scopeId);
        if (isControllerTransientUpsert) {
            if (entry.meta.specimen !== 'controller') return;
            relayControllerTransientLayer({
                wallId: entry.meta.wallId,
                layer,
                origin: data.origin,
                rawText: relayPayload,
                exclude: entry
            });
            return;
        }
        broadcastToScopeRaw(scopeId, relayPayload, entry);
        broadcastToControllersByScopeRaw(scopeId, relayPayload);
        if (!scope || !canvasFor(scope)) relayScope(scopeId, relayPayload);
    }
});

handlers.set('delete_layer', ({ entry, data, scopeId, rawText }) => {
    if (scopeId === null) return;
    const isControllerTransientDelete =
        data.origin === 'controller:add_line_layer' ||
        data.origin === 'controller:erase_line_layer';
    const scope = scopedState.get(scopeId);
    let deletedPersistentLayer = false;
    let deletedControllerTransient = false;

    if (scope) {
        if (isControllerTransientDelete) {
            if (entry.meta.specimen !== 'controller') return;
            deletedControllerTransient = deleteControllerTransientLayer(
                entry.meta.wallId,
                data.numericId
            );
        } else {
            if (
                scope.retired ||
                (data.entityId && canvasFor(scope)?.identity(data.numericId) !== data.entityId)
            ) {
                entry.peer.send(getEditorHydratePayload(scopeId));
                return;
            }
            canvasFor(scope)?.remove(
                data.numericId,
                entry.meta.specimen === 'editor'
                    ? (historyActor(entry) ?? entry.meta.scope)
                    : undefined,
                typeof data.gesture === 'string' && data.gesture.length <= 36
                    ? data.gesture
                    : undefined
            );
            deletedPersistentLayer = scope.layers.delete(data.numericId);
            if (deletedPersistentLayer) {
                forgetCreation(scope.layers, data.numericId);
                clearPlaybackCommand(scopeId, data.numericId);
                markScopeDirty(scope);
                deleteYDocForLayer(scopeId, data.numericId);
            }
            deletedControllerTransient = deleteControllerTransientLayerForScope(
                scopeId,
                data.numericId
            );
            invalidateHydrateCache(scopeId);
        }
    }

    if (deletedPersistentLayer) {
        unregisterActiveVideo(data.numericId, scopeId);
    }
    // deleteLayerNodes(data.numericId);
    if (isControllerTransientDelete || (deletedControllerTransient && !deletedPersistentLayer)) {
        if (entry.meta.specimen !== 'controller') return;
        broadcastToWallNodesRaw(entry.meta.wallId, rawText);
        relayOverlay(entry.meta.wallId, rawText);
        broadcastToControllersByWallRaw(entry.meta.wallId, rawText, entry);
    } else {
        broadcastToScopeRaw(scopeId, rawText, entry);
        broadcastToControllersByScopeRaw(scopeId, rawText);
        if (!scope || !canvasFor(scope)) relayScope(scopeId, rawText);
    }
});

handlers.set('seed_scope', ({ entry, data, scopeId }) => {
    if (scopeId === null) return;
    const scope = scopedState.get(scopeId);
    if (!scope) return;

    const layers = data.layers.map((layer: Layer) =>
        preserveImageDeepZoom(scope.layers.get(layer.numericId), layer)
    );
    // Replace membership wholesale while preserving known image resource metadata.
    forgetCreation(scope.layers);
    canvasFor(scope)?.replace(layers);
    scope.layers.clear();
    for (const layer of layers) {
        if (typeof layer?.numericId === 'number') {
            scope.layers.set(layer.numericId, layer);
        }
    }
    markScopeDirty(scope);

    clearActiveVideosForScope(scopeId);
    clearControllerTransientForScope(scopeId);
    invalidateHydrateCache(scopeId);

    const seed = JSON.stringify({ type: 'hydrate', layers: Array.from(scope.layers.values()) });
    broadcastToControllersByScopeRaw(scopeId, seed);
    if (!scope || !canvasFor(scope)) relayScope(scopeId, seed);
    // Cascade hydrate to all bound walls
    for (const [wallId, boundScope] of wallBindings) {
        if (boundScope === scopeId) {
            hydrateWallNodes(wallId);
        }
    }

    // Broadcast hydrate to other editors in scope
    broadcastToEditors(
        scopeId,
        { type: 'hydrate', layers: Array.from(scope.layers.values()) },
        entry
    );
});

function refreshProgramBindings(commitId: string, changed: string[]) {
    if (changed.length)
        void refreshLivePrograms(commitId, changed).catch((error) =>
            console.error('[Bus] Failed to refresh live backgrounds', error)
        );
}

handlers.set('update_slides', ({ entry, data }) => {
    if (entry.meta.specimen !== 'editor' || entry.meta.scope?.commitId !== data.commitId) return;
    const checked = GSMessageSchema.safeParse(data);
    if (!checked.success || checked.data.type !== 'update_slides') return;
    const { commitId, slides } = checked.data;

    // Persist metadata to DB (no layer changes)
    let changed: string[] = [];
    let canonical = slides,
        revision = 0;
    persistSlideMetadata(
        commitId,
        slides,
        checked.data.createSlideIds ?? checked.data.createSlideId,
        checked.data.intent,
        (list, r, programs) => {
            changed = programs;
            canonical = list;
            revision = r;
        },
        historyActor(entry)
    ).then((ok) => {
        if (data.requestId)
            sendJSON(entry.peer, {
                type: 'slide_update_response',
                requestId: data.requestId,
                success: ok
            });
        if (!ok) {
            console.error(`[Bus] Failed to persist slide metadata for commit ${commitId}`);
            return;
        }

        // Broadcast slides_updated to all editors + controllers on this commit
        const payload = JSON.stringify({
            type: 'slides_updated',
            commitId,
            slides: canonical,
            revision
        });
        broadcastToEditorsByCommit(commitId, payload);
        notifyControllersByCommit(commitId, payload);
        getCluster()?.relay({ kind: 'slides', commitId, payload });
        refreshProgramBindings(commitId, changed);
    });
});

handlers.set('reboot', ({ entry, data, scopeId, rawText }) => {
    // The Gallery's *Refresh* reloads every screen of its own wall on every gateway, whatever the
    // wall shows (decision 94); authorisation has already checked the wall is the Gallery's.
    if (entry.meta.specimen === 'gallery') {
        void refreshGalleryWall(entry.meta, data.wallId);
        return;
    }
    if (scopeId !== null) {
        broadcastToWallsRaw(scopeId, rawText);
        relayScope(scopeId, rawText);
    }
});

handlers.set('stage_dirty', ({ scopeId }) => {
    if (scopeId === null) return;
    const scope = scopedState.get(scopeId);
    if (scope) markScopeDirty(scope);
});

/**
 * Pointer presence is a pure relay: no scope state, no peer registry, no
 * lifecycle. Receivers age cursors out on their own, so a peer that leaves,
 * navigates or drops simply stops being echoed and fades.
 */
handlers.set('pointer', ({ entry, data, scopeId }) => {
    if (scopeId === null || entry.meta.specimen !== 'editor') return;
    const { x, y } = data;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;

    // Clients throttle to POINTER_BROADCAST_INTERVAL_MS; this floor keeps a
    // modified client from turning one socket into an unbounded fanout.
    const now = Date.now();
    if (entry.lastPointerAt !== undefined && now - entry.lastPointerAt < POINTER_RELAY_FLOOR_MS) {
        return;
    }
    entry.lastPointerAt = now;

    broadcastToEditorsRaw(
        scopeId,
        JSON.stringify({
            type: 'pointer',
            // Per-connection, so one user in two tabs shows as two cursors.
            peerId: entry.peer.id,
            email: entry.meta.authContext?.user?.email ?? '',
            x,
            y
        } satisfies GSMessage),
        // Exclude the sending connection, not the sending user.
        entry
    );
});

handlers.set('leave_scope', ({ entry }) => {
    const meta = entry.meta;
    if (meta.specimen !== 'editor' || !meta.scope) return;
    const scopeId = meta.scope.scopeId;
    setEditorScope(entry, null);
    handleEditorScopeVacated(scopeId);
    logPeerCounts();
});

handlers.set('stage_save', ({ entry, data, scopeId }) => {
    if (scopeId === null) {
        sendJSON(entry.peer, {
            type: 'stage_save_response',
            requestId: data.requestId,
            success: false,
            error: 'Not in a scope'
        });
        return;
    }

    const capturedScopeId = scopeId;
    const capturedEntry = entry;

    const scope = scopedState.get(capturedScopeId);
    async function capture() {
        if (
            !scope ||
            (!data.isAutoSave && !(await flushPeers(scope.commitId))) ||
            scopedState.get(capturedScopeId) !== scope
        )
            return {
                success: false,
                commitId: undefined,
                error: 'Could not confirm changes on all gateways. Retry the save.'
            };
        return saveScope(
            capturedScopeId,
            data.message,
            data.isAutoSave ?? false,
            capturedEntry.meta.authContext?.user?.email ?? null
        );
    }
    void capture().then((result) => {
        const response: GSMessage = {
            type: 'stage_save_response',
            requestId: data.requestId,
            success: result.success,
            commitId: result.commitId,
            error: result.error
        };
        sendJSON(capturedEntry.peer, response);

        if (result.success) {
            broadcastToEditors(capturedScopeId, response, capturedEntry);
        }
    });
});

handlers.set('bind_wall', ({ entry, data }) => {
    // Controllers and the wall's own Gallery bind directly; Studio asks via request_bind_wall.
    // The sender hears the outcome (GAL-20); wall_binding_changed confirms it to everyone.
    const reply = (
        outcome: Pick<BindOutcome, 'ok' | 'error'> | { ok: false; error: 'not_allowed' }
    ) =>
        sendJSON(entry.peer, {
            type: 'bind_wall_result',
            requestId: data.requestId,
            wallId: data.wallId,
            ok: outcome.ok,
            ...(outcome.ok ? {} : { reason: outcome.error })
        });
    void (async () => {
        if (
            entry.meta.authContext?.portal?.wallId &&
            data.wallId !== entry.meta.authContext.portal.wallId
        )
            return reply({ ok: false, error: 'not_allowed' });
        if (
            entry.meta.specimen === 'controller' &&
            wallBindingSources.get(data.wallId) === 'gallery'
        ) {
            const auth = entry.meta.authContext;
            if (entry.meta.wallId !== data.wallId)
                return reply({ ok: false, error: 'not_allowed' });
            return reply(
                await navigateBoundSlide(
                    data.wallId,
                    data.projectId,
                    data.commitId,
                    data.slideId,
                    auth?.portal?.revision ?? wallRevisions.get(data.wallId) ?? 0
                )
            );
        }
        const gallery = entry.meta.specimen === 'gallery';
        if (gallery) {
            // Another Gallery's presentation is the room's to give away (flow review #12).
            const boundScope = wallBindings.get(data.wallId);
            const current = scopedState.get(boundScope ?? -1);
            const approval = requiresRoomApproval(
                {
                    signage: false,
                    holder:
                        boundScope === undefined
                            ? null
                            : (wallBindingSources.get(data.wallId) ?? null),
                    ownedByRequester:
                        galleryPresenters.get(data.wallId) === entry.peer.id ||
                        (current?.projectId === data.projectId &&
                            current?.commitId === data.commitId),
                    otherGalleries: galleriesOfWall(data.wallId, entry.peer.id),
                    // The requester is a Gallery of this wall.
                    hasGallery: true
                },
                'gallery'
            );
            if (approval.route === 'approve-in-room') {
                const slideId = await resolveBoundSlideId(
                    data.projectId,
                    data.commitId,
                    data.slideId
                );
                if (!slideId) return reply({ ok: false, error: 'invalid_slide' });
                askTheRoom(
                    entry.peer.id,
                    {
                        requestId: data.requestId,
                        revision: wallRevisions.get(data.wallId) ?? 0,
                        wallId: data.wallId,
                        projectId: data.projectId,
                        commitId: data.commitId,
                        slideId,
                        source: 'gallery'
                    },
                    'Another Gallery'
                );
                return;
            }
        }
        const outcome = await performLiveBind(
            data.wallId,
            data.projectId,
            data.commitId,
            data.slideId,
            gallery ? 'gallery' : 'live',
            false,
            gallery ? undefined : (wallRevisions.get(data.wallId) ?? 0)
        );
        if (outcome.ok && gallery) galleryPresenters.set(data.wallId, entry.peer.id);
        reply(outcome);
    })();
});

/**
 * Whether a Gallery of the wall, other than `except`, is connected on any gateway; null when the
 * cluster cannot say.
 */
function galleriesOfWall(wallId: string, except?: string): boolean | null {
    for (const gallery of galleriesByWallId.get(wallId) ?? [])
        if (gallery.peer.id !== except) return true;
    const remote = getCluster()?.remotePresence();
    if (remote === null) return null;
    return Boolean(remote?.some((p) => p.galleries.includes(wallId)));
}

handlers.set('request_bind_wall', ({ entry, data }) => {
    if (entry.meta.specimen !== 'editor') {
        sendJSON(entry.peer, {
            type: 'bind_override_result',
            requestId: data.requestId,
            wallId: data.wallId,
            allow: false,
            reason: 'invalid'
        });
        return;
    }
    const user = entry.meta.authContext?.user;
    const userEmail = entry.meta.specimen === 'editor' ? user?.email : undefined;

    // Cancel or a disconnect can arrive while the checks below await the database.
    openBindRequest(data.requestId, entry.peer.id, data.wallId);
    const withdrawn = () => bindRequestWithdrawn(data.requestId);
    void (async () => {
        if (!canBindWall(user, await findWallForBind(data.wallId))) {
            await logAuditDenied({
                action: 'WS_BIND_WALL_DENIED',
                actorId: userEmail ?? entry.peer.id,
                projectId: data.projectId,
                reasonCode: 'WALL_LIVE_PREVIEW_FORBIDDEN',
                resourceType: 'wall',
                resourceId: data.wallId,
                executionContext: {
                    surface: 'ws',
                    operation: 'request_bind_wall',
                    peerId: entry.peer.id,
                    details: { commitId: data.commitId }
                }
            });
            sendBindOverrideResult(entry.peer.id, {
                type: 'bind_override_result',
                requestId: data.requestId,
                wallId: data.wallId,
                allow: false,
                reason: 'denied'
            });
            return;
        }

        const resolvedSlideId = await resolveBoundSlideId(
            data.projectId,
            data.commitId,
            data.slideId
        );
        if (!resolvedSlideId) {
            sendBindOverrideResult(entry.peer.id, {
                type: 'bind_override_result',
                requestId: data.requestId,
                wallId: data.wallId,
                allow: false,
                reason: 'invalid'
            });
            return;
        }

        const targetScopeId = internScope(data.projectId, data.commitId, resolvedSlideId);
        await refreshBinding(data.wallId);
        const revision = wallRevisions.get(data.wallId) ?? 0;
        const currentScopeId = wallBindings.get(data.wallId);
        const holder =
            currentScopeId === undefined ? null : (wallBindingSources.get(data.wallId) ?? null);
        const signage = await isWallTargetedBySignage(data.wallId);
        // Scope membership moves asynchronously and may be hosted by another gateway.
        const ownedByRequester =
            holder === 'live' &&
            (currentScopeId === targetScopeId ||
                (!!userEmail &&
                    (await dbCol.walls.ownsLiveBinding(data.wallId, revision, userEmail))));
        const hasGallery =
            holder !== null &&
            (await dbCol.devices.findByWall(data.wallId)).some(
                (device) => device.kind === 'gallery' && device.status !== 'revoked'
            );
        const approval = requiresRoomApproval(
            {
                signage,
                holder,
                ownedByRequester,
                otherGalleries: galleriesOfWall(data.wallId),
                hasGallery
            },
            'studio'
        );

        if (approval.route === 'direct') {
            if (withdrawn()) return;
            const result = await performLiveBind(
                data.wallId,
                data.projectId,
                data.commitId,
                resolvedSlideId,
                'live',
                signage,
                revision,
                userEmail
            );
            sendBindOverrideResult(entry.peer.id, {
                type: 'bind_override_result',
                requestId: data.requestId,
                wallId: data.wallId,
                allow: result.ok,
                reason: result.ok
                    ? 'not_required'
                    : result.error === 'unknown_wall'
                      ? 'unknown_wall'
                      : 'invalid'
            });
            return;
        }

        // Room devices see the requester's name, never their email (GAL-40, GAL-45).
        const requesterName = userEmail
            ? (
                  await collections.users.findOne({ email: userEmail }, { projection: { name: 1 } })
              )?.name?.trim()
            : undefined;
        const roomName = requesterName && !requesterName.includes('@') ? requesterName : null;
        const request = {
            requestId: data.requestId,
            revision,
            requesterEmail: userEmail,
            wallId: data.wallId,
            projectId: data.projectId,
            commitId: data.commitId,
            slideId: resolvedSlideId,
            source: 'live' as const
        };

        if (approval.route === 'approve-in-room') {
            askTheRoom(entry.peer.id, request, roomName);
            return;
        }

        // A signage wall: an operator approves within 30 minutes (GAL-66, GAL-88, OPS-77).
        const loopName =
            (await dbCol.signageSlideshows.findEnabledByTargetWall(data.wallId))?.name ?? null;
        const expiresAt = askOperators(entry.peer.id, { ...request, loopName }, () => {
            void dbCol.walls
                .closeTakeoverRequest(data.wallId, data.requestId)
                .catch((error) => console.warn('[WS] Could not close a takeover request', error));
        });
        if (expiresAt === null) return;
        await dbCol.walls.openTakeoverRequest(data.wallId, {
            requestId: data.requestId,
            requesterEmail: userEmail ?? null,
            requesterName: roomName,
            projectId: data.projectId,
            commitId: data.commitId,
            slideId: resolvedSlideId,
            loopName,
            requestedAt: Date.now(),
            expiresAt
        });
        // Settled while it was being written: take it out of the queue again.
        if (!pendingBindOverrides.has(data.requestId))
            await dbCol.walls.closeTakeoverRequest(data.wallId, data.requestId);
    })().finally(() => closeBindRequest(data.requestId));
});

// *Cancel* while asking the room: only the requester's own connection withdraws its request.
handlers.set('withdraw_bind_request', ({ entry, data }) => {
    if (entry.meta.specimen !== 'editor') return;
    withdrawBindOverride(entry.peer.id, data.requestId, data.wallId);
});

handlers.set('bind_override_decision', ({ entry, data }) => {
    if (entry.meta.specimen !== 'gallery') return;
    if (entry.meta.wallId !== data.wallId) return;

    // The Gallery that asked cannot answer its own request (flow review #12).
    if (pendingBindOverrides.get(data.requestId)?.requesterPeerId === entry.peer.id) return;
    const decision = {
        wallId: data.wallId,
        requestId: data.requestId,
        allow: data.allow === true,
        approver: 'room' as const
    };
    getCluster()?.relay({ kind: 'decision', ...decision });
    applyDecision(decision);
});

handlers.set('unbind_wall', ({ data }) => {
    const revision = wallRevisions.get(data.wallId) ?? 0;
    void (async () => {
        if (await isWallTargetedBySignage(data.wallId)) {
            if (wallBindingSources.get(data.wallId) === 'live')
                await releaseBinding(data.wallId, revision);
            process.__SIGNAGE_CONFIG_CHANGED__?.();
            return;
        }
        await releaseBinding(data.wallId, revision);
    })().catch((error) => console.warn('[WS] Unbind failed', error));
});

handlers.set('video_play', ({ data, scopeId }) => {
    if (scopeId === null) return;
    const layer = scopedState.get(scopeId)?.layers.get(data.numericId);
    if (layer?.type === 'video') {
        if (layer.playback.status === 'playing') return;
        if (layer.duration > 0 && layer.playback.anchorMediaTime >= layer.duration)
            layer.playback.anchorMediaTime = 0;
        const leadMs = estimatePlaybackLeadMs(scopeId);
        layer.playback.status = 'playing';
        layer.playback.anchorServerTime = Date.now() + leadMs;
        registerActiveVideo(data.numericId, scopeId, layer);
        invalidateHydrateCache(scopeId);
        const payload = JSON.stringify({
            type: 'video_sync',
            numericId: data.numericId,
            playback: layer.playback
        });
        broadcastToControllersByScopeRaw(scopeId, payload);
        relayScope(scopeId, payload, undefined, undefined, undefined, data.numericId);
        sendVideoSyncToRelevantWalls(data.numericId, scopeId, layer.playback, {
            criticalToWalls: true
        });
    }
});

handlers.set('video_pause', ({ data, scopeId }) => {
    if (scopeId === null) return;
    const layer = scopedState.get(scopeId)?.layers.get(data.numericId);
    if (layer?.type === 'video' && layer.playback.status === 'playing') {
        let elapsed = (Date.now() - layer.playback.anchorServerTime) / 1000;
        if (elapsed < 0) elapsed = 0;

        layer.playback.status = 'paused';
        const position = layer.playback.anchorMediaTime + elapsed;
        layer.playback.anchorMediaTime =
            layer.duration > 0
                ? (layer.loop ?? true)
                    ? position % layer.duration
                    : Math.min(position, layer.duration)
                : position;
        layer.playback.anchorServerTime = 0;

        unregisterActiveVideo(data.numericId, scopeId);
        invalidateHydrateCache(scopeId);
        const payload = JSON.stringify({
            type: 'video_sync',
            numericId: data.numericId,
            playback: layer.playback
        });
        broadcastToControllersByScopeRaw(scopeId, payload);
        relayScope(scopeId, payload, undefined, undefined, undefined, data.numericId);
        sendVideoSyncToRelevantWalls(data.numericId, scopeId, layer.playback, {
            criticalToWalls: true
        });
    }
});

handlers.set('video_seek', ({ data, scopeId }) => {
    if (scopeId === null) return;
    const layer = scopedState.get(scopeId)?.layers.get(data.numericId);
    if (layer?.type === 'video') {
        layer.playback.status = 'paused';
        layer.playback.anchorMediaTime = data.mediaTime;
        layer.playback.anchorServerTime = 0;

        unregisterActiveVideo(data.numericId, scopeId);
        invalidateHydrateCache(scopeId);
        const payload = JSON.stringify({
            type: 'video_sync',
            numericId: data.numericId,
            playback: layer.playback
        });
        broadcastToControllersByScopeRaw(scopeId, payload);
        relayScope(scopeId, payload, undefined, undefined, undefined, data.numericId);
        sendVideoSyncToRelevantWalls(data.numericId, scopeId, layer.playback, {
            criticalToWalls: true
        });
    }
});

// ── Special message handlers (not registered in handlers Map) ───────────────

export async function handleHello(peer: Peer, data: Record<string, any>) {
    // Full Zod validation on handshake
    const parsed = HelloSchema.parse(data);

    // Re-registration: clean up old state first
    const existing = peers.get(peer.id);
    if (existing) unregisterPeer(peer.id);
    editorProjectPermissions.delete(peer.id);
    clearPendingHelloAuth(peer.id);

    if (parsed.specimen === 'editor') {
        const {
            authContext: { user }
        } = await resolveAuthContextFromRequest(peer.request);
        if (!user) {
            await logAuditDenied({
                action: 'WS_HANDSHAKE_DENIED',
                reasonCode: 'MISSING_SESSION',
                resourceType: 'ws_message',
                resourceId: 'hello',
                executionContext: {
                    surface: 'ws',
                    operation: 'hello',
                    peerId: peer.id,
                    details: { specimen: 'editor' }
                }
            });
            sendJSON(peer, { type: 'auth_denied', reason: 'missing_session' });
            try {
                peer.close();
            } catch {
                // no-op
            }
            return;
        }
        registerPeer(peer, {
            specimen: 'editor',
            authContext: {
                user
            }
        });
        sendJSON(peer, { type: 'hello_authenticated' });
        console.log('[WS] Editor registered (no scope)');
        logPeerCounts();
        return;
    }

    issueHelloChallenge(peer, parsed);
}

export async function handleHelloAuth(peer: Peer, data: Record<string, any>) {
    const parsed = GSMessageSchema.parse(data);
    if (parsed.type !== 'hello_auth') return;

    const pending = pendingHelloAuthByPeer.get(peer.id);
    if (!pending) {
        console.warn(`[WS] hello_auth without pending challenge from peer ${peer.id}`);
        await logAuditDenied({
            action: 'WS_HANDSHAKE_DENIED',
            reasonCode: 'MISSING_HELLO_CHALLENGE',
            resourceType: 'ws_message',
            resourceId: 'hello_auth',
            executionContext: {
                surface: 'ws',
                operation: 'hello_auth',
                peerId: peer.id
            }
        });
        return;
    }

    let authenticated = false;
    const resolvedAuth: import('~/server/requestAuthContext').AuthContext = {};

    if (parsed.proof.signature && pending.hello.devicePublicKey) {
        const valid = await verifyDeviceSignature(
            pending.hello.devicePublicKey,
            pending.nonce,
            parsed.proof.signature
        );
        if (valid) {
            const kind: 'wall' | 'controller' | 'gallery' =
                pending.hello.specimen === 'wall'
                    ? 'wall'
                    : pending.hello.specimen === 'controller'
                      ? 'controller'
                      : 'gallery';
            const ensuredDevice = await ensureDeviceByPublicKey({
                publicKey: pending.hello.devicePublicKey,
                kind
            });
            authenticated = true;
            if (pending.hello.specimen === 'wall') {
                resolvedAuth.device = {
                    id: ensuredDevice.id,
                    kind: 'wall',
                    wallId: pending.hello.wallId
                };
            } else if (pending.hello.specimen === 'controller') {
                resolvedAuth.device = {
                    id: ensuredDevice.id,
                    kind: 'controller',
                    wallId: pending.hello.wallId
                };
            } else {
                resolvedAuth.device = {
                    id: ensuredDevice.id,
                    kind: 'gallery',
                    ...(pending.hello.wallId ? { wallId: pending.hello.wallId } : {})
                };
            }
        } else {
            console.warn(`[WS] Invalid hello signature from peer ${peer.id}`);
        }
    }

    if (parsed.proof.portalToken) {
        if (pending.hello.specimen === 'controller') {
            const validated = await validatePortalToken(parsed.proof.portalToken);
            if (validated && validated.wallId === pending.hello.wallId) {
                resolvedAuth.portal = {
                    wallId: validated.wallId,
                    revision: validated.revision,
                    expiresAt: validated.expiresAt
                };
                if (!authenticated) {
                    authenticated = true;
                }
            } else if (!authenticated) {
                console.warn(`[WS] Invalid controller portal token on peer ${peer.id}`);
            }
        } else if (!authenticated) {
            console.warn(
                `[WS] portalToken proof is only supported for controller peers (${peer.id})`
            );
        }
    }

    if (!authenticated) {
        clearPendingHelloAuth(peer.id);
        console.warn(`[WS] hello_auth failed for peer ${peer.id}`);
        await logAuditDenied({
            action: 'WS_HANDSHAKE_DENIED',
            reasonCode: 'HELLO_AUTH_FAILED',
            resourceType: 'ws_message',
            resourceId: 'hello_auth',
            executionContext: {
                surface: 'ws',
                operation: 'hello_auth',
                peerId: peer.id,
                details: { specimen: pending.hello.specimen }
            }
        });
        try {
            peer.close();
        } catch {
            // no-op
        }
        return;
    }

    const {
        authContext: { user }
    } = await resolveAuthContextFromRequest(peer.request);
    if (user) {
        resolvedAuth.user = user;
    }

    const registration = await completeHelloRegistration(peer, pending.hello, resolvedAuth);
    if (registration.rejected) {
        clearPendingHelloAuth(peer.id);
        return;
    }

    sendJSON(peer, { type: 'hello_authenticated' });
    if (!registration.pendingEnrollment) {
        clearPendingHelloAuth(peer.id);
    }
}

export async function handleSwitchScope(peer: Peer, data: Record<string, any>) {
    const parsed = GSMessageSchema.parse(data);
    if (parsed.type !== 'switch_scope') return;

    if (!(await enforceWsRateLimit(peer, parsed.type, { projectId: parsed.projectId }))) {
        return;
    }

    const existing = peers.get(peer.id);
    if (existing && existing.meta.specimen !== 'editor') {
        console.warn(`[WS] switch_scope rejected for non-editor peer ${peer.id}`);
        await logAuditDenied({
            action: 'WS_MESSAGE_DENIED',
            reasonCode: 'SWITCH_SCOPE_NON_EDITOR',
            resourceType: 'ws_message',
            resourceId: 'switch_scope',
            authContext: existing.meta.authContext,
            executionContext: {
                surface: 'ws',
                operation: 'switch_scope',
                peerId: peer.id,
                details: { specimen: existing.meta.specimen }
            }
        });
        return;
    }

    if (!existing || existing.meta.specimen !== 'editor') {
        console.warn(`[WS] switch_scope from unauthenticated peer ${peer.id}`);
        await logAuditDenied({
            action: 'WS_MESSAGE_DENIED',
            reasonCode: 'SWITCH_SCOPE_UNAUTHENTICATED',
            resourceType: 'ws_message',
            resourceId: 'switch_scope',
            executionContext: {
                surface: 'ws',
                operation: 'switch_scope',
                peerId: peer.id
            }
        });
        return;
    }

    if (parsed.historyId) historyTabs.set(existing, parsed.historyId);
    const registered = await registerEditorPeer(peer, {
        projectId: parsed.projectId,
        commitId: parsed.commitId,
        slideId: parsed.slideId
    });
    if (!registered) return;

    // Seed the project's shared state and hand it to the joining editor.
    const context = await getOrLoadProjectContext(parsed.projectId);
    sendJSON(peer as unknown as PeerEntry['peer'], projectContextPayload(context));

    console.log(
        `[WS] Editor switched scope=${makeScopeLabel(parsed.projectId, parsed.commitId, parsed.slideId)}`
    );
    logPeerCounts();
}

handlers.set('record_colour', ({ entry, data }) => {
    if (entry.meta.specimen !== 'editor') return;
    const projectId = entry.meta.scope?.projectId;
    if (!projectId || typeof data.colour !== 'string') return;

    // Only a change is broadcast, so re-picking the leading colour costs nothing.
    const context = recordProjectColour(projectId, data.colour);
    if (context) broadcastProjectContext(context);
});
