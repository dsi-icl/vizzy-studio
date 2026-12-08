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
    cancelWallUnbindGrace,
    clearActiveVideosForScope,
    clearControllerTransientForScope,
    deleteControllerTransientLayer,
    deleteControllerTransientLayerForScope,
    deleteYDocForLayer,
    editorsByScope,
    EMPTY_HYDRATE,
    estimatePlaybackLeadMs,
    getEditorHydratePayload,
    getWallHydratePayload,
    hydrateWallNodes,
    internScope,
    invalidateHydrateCache,
    logPeerCounts,
    notifyControllers,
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
    unbindWall,
    unregisterActiveVideo,
    unregisterPeer,
    galleriesByWallId,
    signageBlankWalls,
    wallBindings,
    wallBindingIds,
    wallBindingSources,
    type PeerEntry
} from '~/lib/busState';
import { markWallPresentationReady } from '~/lib/busState.presentation';
import {
    broadcastProjectContext,
    getOrLoadProjectContext,
    projectContextPayload,
    recordProjectColour
} from '~/lib/busState.projectContext';
import { preserveImageDeepZoom } from '~/lib/mediaUtils';
import { NetworkInfluenceSchema } from '~/lib/network/schema';
import { validatePortalToken } from '~/lib/portalTokens';
import { markScopeDirty } from '~/lib/scopePersistence';
import { canBindWall } from '~/lib/signageAccess';
import {
    GSMessageSchema,
    HelloSchema,
    makeScopeLabel,
    type GSMessage,
    type Layer
} from '~/lib/types';
import { logAuditDenied } from '~/server/audit';
import { dbCol } from '~/server/collections';
import { ensureDeviceByPublicKey } from '~/server/devices';
import { resolveAuthContextFromRequest } from '~/server/requestAuthContext';
import { recordServeTiming, serveTraceId } from '~/server/serveTiming';

import { editorProjectPermissions, enforceWsRateLimit } from './bus.authz';
import {
    broadcastWallBindingToEditors,
    broadcastWallBindingToGalleries,
    broadcastWallNodeCountToEditors,
    clearPendingBindOverride,
    BIND_OVERRIDE_TIMEOUT_MS,
    pendingBindOverrides,
    pendingBindOverrideByWall,
    performLiveBind,
    findWallForBind,
    isWallTargetedBySignage,
    resolveBoundSlideId,
    sendBindOverrideResult,
    sendSlidesSnapshotToControllerPeer
} from './bus.binding';
import {
    clearPendingHelloAuth,
    issueHelloChallenge,
    pendingHelloAuthByPeer,
    verifyDeviceSignature
} from './bus.crypto';
import {
    completeHelloRegistration,
    handleEditorScopeVacated,
    registerEditorPeer
} from './bus.peers';
import {
    applyControllerTransientLayer,
    relayControllerTransientLayer
} from './bus.transientLayers';

export interface HandlerCtx {
    entry: PeerEntry;
    data: Record<string, any>;
    scopeId: number | null;
    rawText: string;
}

export type Handler = (ctx: HandlerCtx) => void;

export const handlers = new Map<string, Handler>();

/**
 * Floor between two pointer relays from the same connection. Sits well under
 * the client's send interval so ordinary jitter is never mistaken for abuse.
 */
const POINTER_RELAY_FLOOR_MS = 50;

const lastPlaybackCommandAt = new Map<string, number>();

function playbackCommandKey(scopeId: number, numericId: number): string {
    return `${scopeId}:${numericId}`;
}

function shouldApplyPlaybackCommand(
    scopeId: number,
    numericId: number,
    issuedAt: unknown
): boolean {
    const now = Date.now();
    const fromClient = typeof issuedAt === 'number' && Number.isFinite(issuedAt) ? issuedAt : null;
    // Protect against cross-device clock skew: trust client timestamp only if it is near server now.
    const stamp = fromClient !== null && Math.abs(fromClient - now) <= 15_000 ? fromClient : now;
    const key = playbackCommandKey(scopeId, numericId);
    const prev = lastPlaybackCommandAt.get(key);
    if (prev !== undefined && stamp < prev) return false;
    lastPlaybackCommandAt.set(key, stamp);
    return true;
}

function clearPlaybackCommand(scopeId: number, numericId: number) {
    lastPlaybackCommandAt.delete(playbackCommandKey(scopeId, numericId));
}

// ── Handler registrations ───────────────────────────────────────────────────

handlers.set('wall_slide_ready', ({ entry, data }) => {
    if (entry.meta.specimen !== 'wall' || typeof data.presentationId !== 'string') return;
    markWallPresentationReady(entry.meta.wallId, entry.peer.id, data.presentationId);
});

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

handlers.set('wall_serve_loaded', ({ entry, data }) => {
    if (entry.meta.specimen !== 'wall') return;
    const parsed = GSMessageSchema.safeParse(data);
    if (!parsed.success || parsed.data.type !== 'wall_serve_loaded') return;
    if (wallBindingIds.get(entry.meta.wallId) !== parsed.data.bindingId) return;
    recordServeTiming('iframe-load', parsed.data.elapsedMs, {
        traceId: serveTraceId(parsed.data.bindingId),
        wallId: entry.meta.wallId,
        col: entry.meta.col,
        row: entry.meta.row
    });
});

handlers.set('clear_stage', ({ entry, scopeId }) => {
    if (scopeId === null) return;
    const scope = scopedState.get(scopeId);
    if (scope) {
        for (const numericId of scope.layers.keys()) {
            clearPlaybackCommand(scopeId, numericId);
        }
        scope.layers.clear();
        markScopeDirty(scope);
    }
    clearActiveVideosForScope(scopeId);
    clearControllerTransientForScope(scopeId);
    // clearLayerNodesForScope(scopeId);
    invalidateHydrateCache(scopeId);
    const clearPayload = { type: 'hydrate', layers: [] } satisfies GSMessage;
    broadcastToScope(scopeId, clearPayload, entry);
    broadcastToControllersByScopeRaw(scopeId, JSON.stringify(clearPayload));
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
                scope.layers.set(layer.numericId, layer);
                markScopeDirty(scope);
                invalidateHydrateCache(scopeId);
                // A new layer exists only in memory until the 30s autosave tick.
                // Anything reading it from the commit — the Yjs text session
                // does — would fail for that whole window, so make it durable
                // now. Updates to an existing layer can wait for the tick.
                const createRequestId =
                    typeof data.createRequestId === 'string' ? data.createRequestId : null;
                const numericId = layer.numericId;

                if (isNewLayer) {
                    persistScopeNow(scopeId, 'Layer added', (result) => {
                        if (!createRequestId) return;
                        sendJSON(entry.peer, {
                            type: 'layer_create_response',
                            createRequestId,
                            numericId,
                            success: result.success,
                            error: result.error
                        });
                    });
                } else if (createRequestId) {
                    // Already present, so this is a resend after a reconnect or
                    // a scope reseeded from the commit. The layer is durable
                    // either way. Without this the editor waits out its timeout
                    // and rehydrates the slide, discarding unsaved work over a
                    // create that actually succeeded.
                    sendJSON(entry.peer, {
                        type: 'layer_create_response',
                        createRequestId,
                        numericId,
                        success: true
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
    }
});

handlers.set('network_influence', ({ entry, data, scopeId }) => {
    if (scopeId === null) return;
    const scope = scopedState.get(scopeId);
    if (!scope) return;
    const layer = scope.layers.get(data.numericId);
    if (layer?.type !== 'graph' || !layer.network || layer.config.locked) return;
    const parsed = NetworkInfluenceSchema.safeParse(data.influence);
    if (!parsed.success) return;
    const influence = parsed.data;
    const ids = new Set(layer.network.data.nodes.map((node) => node.id));
    if (!ids.has(influence.activeNodeId)) return;
    if (Object.keys(influence.values).some((id) => !ids.has(id))) return;
    if (
        influence.visibleNodeIds &&
        (new Set(influence.visibleNodeIds).size !== influence.visibleNodeIds.length ||
            influence.visibleNodeIds.some((id) => !ids.has(id)))
    )
        return;
    if (JSON.stringify(layer.network.influence) === JSON.stringify(influence)) return;
    scope.layers.set(data.numericId, {
        ...layer,
        network: { ...layer.network, influence }
    });
    markScopeDirty(scope);
    invalidateHydrateCache(scopeId);
    broadcastToScopeRaw(
        scopeId,
        JSON.stringify({
            type: 'network_influence',
            numericId: data.numericId,
            influence
        }),
        entry
    );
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
            deletedPersistentLayer = scope.layers.delete(data.numericId);
            if (deletedPersistentLayer) {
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
        broadcastToControllersByWallRaw(entry.meta.wallId, rawText, entry);
    } else {
        broadcastToScopeRaw(scopeId, rawText, entry);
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

handlers.set('update_slides', ({ entry, data }) => {
    const { commitId, slides } = data;
    if (!commitId || !Array.isArray(slides)) return;

    // Persist metadata to DB (no layer changes)
    persistSlideMetadata(commitId, slides).then((ok) => {
        if (!ok) {
            console.error(`[Bus] Failed to persist slide metadata for commit ${commitId}`);
            return;
        }

        // Broadcast slides_updated to all editors + controllers on this commit
        const payload = JSON.stringify({ type: 'slides_updated', commitId, slides });
        broadcastToEditorsByCommit(commitId, payload, entry);
        notifyControllersByCommit(commitId, payload);
    });
});

handlers.set('reboot', ({ scopeId, rawText }) => {
    if (scopeId !== null) {
        broadcastToWallsRaw(scopeId, rawText);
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
            success: false,
            error: 'Not in a scope'
        });
        return;
    }

    const capturedScopeId = scopeId;
    const capturedEntry = entry;

    saveScope(
        capturedScopeId,
        data.message,
        data.isAutoSave ?? false,
        capturedEntry.meta.authContext?.user?.email ?? null
    ).then((result) => {
        const response: GSMessage = {
            type: 'stage_save_response',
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
    // Editors should route through request_bind_wall (approval gate).
    // Keep bind_wall for controllers and system/internal callers.
    void (async () => {
        if (
            entry.meta.authContext?.portal?.wallId &&
            data.wallId !== entry.meta.authContext.portal.wallId
        ) {
            return;
        }
        const source =
            entry.meta.specimen === 'gallery'
                ? 'gallery'
                : entry.meta.specimen === 'controller' &&
                    wallBindingSources.get(data.wallId) === 'gallery'
                  ? 'gallery'
                  : 'live';
        await performLiveBind(data.wallId, data.projectId, data.commitId, data.slideId, source);
    })();
});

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
        const currentScopeId = wallBindings.get(data.wallId);
        const hasConflict = currentScopeId !== undefined && currentScopeId !== targetScopeId;

        if (await isWallTargetedBySignage(data.wallId)) {
            process.__SIGNAGE_SUPPRESS_WALL__?.(data.wallId);
            const result = await performLiveBind(
                data.wallId,
                data.projectId,
                data.commitId,
                resolvedSlideId,
                'live',
                true
            );
            if (!result.ok) process.__SIGNAGE_RESUME_WALL__?.(data.wallId);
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

        // If the wall is live-bound and the requester is already in the currently-bound
        // scope (i.e. same user navigating slides — switch_scope is async so their scope
        // entry still reflects the old slide when this message is processed), let them
        // re-bind without going through the gallery override flow.
        const isSameUser =
            hasConflict &&
            userEmail !== undefined &&
            wallBindingSources.get(data.wallId) === 'live' &&
            [...(editorsByScope.get(currentScopeId!) ?? [])].some(
                (e) => e.meta.specimen === 'editor' && e.meta.authContext?.user?.email === userEmail
            );

        if (!hasConflict || isSameUser) {
            const result = await performLiveBind(
                data.wallId,
                data.projectId,
                data.commitId,
                resolvedSlideId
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

        const galleries = galleriesByWallId.get(data.wallId);
        const hasGalleryApprover = Boolean(galleries && galleries.size > 0);
        if (!hasGalleryApprover) {
            const result = await performLiveBind(
                data.wallId,
                data.projectId,
                data.commitId,
                resolvedSlideId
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

        const existingRequestId = pendingBindOverrideByWall.get(data.wallId);
        if (existingRequestId) {
            clearPendingBindOverride(existingRequestId);
        }

        const expiresAt = Date.now() + BIND_OVERRIDE_TIMEOUT_MS;
        const timer = setTimeout(() => {
            const pending = clearPendingBindOverride(data.requestId);
            if (!pending) return;
            sendBindOverrideResult(pending.requesterPeerId, {
                type: 'bind_override_result',
                requestId: pending.requestId,
                wallId: pending.wallId,
                allow: false,
                reason: 'timeout'
            });
        }, BIND_OVERRIDE_TIMEOUT_MS);

        pendingBindOverrides.set(data.requestId, {
            requestId: data.requestId,
            requesterPeerId: entry.peer.id,
            wallId: data.wallId,
            projectId: data.projectId,
            commitId: data.commitId,
            slideId: resolvedSlideId,
            timer
        });
        pendingBindOverrideByWall.set(data.wallId, data.requestId);

        const requestPayload = JSON.stringify({
            type: 'bind_override_requested',
            requestId: data.requestId,
            wallId: data.wallId,
            projectId: data.projectId,
            commitId: data.commitId,
            slideId: resolvedSlideId,
            expiresAt,
            ...(userEmail ? { requesterEmail: userEmail } : {})
        } satisfies GSMessage);

        for (const galleryEntry of galleries!) {
            galleryEntry.peer.send(requestPayload);
        }
    })();
});

handlers.set('bind_override_decision', ({ entry, data }) => {
    if (entry.meta.specimen !== 'gallery') return;
    if (entry.meta.wallId !== data.wallId) return;

    let pending = clearPendingBindOverride(data.requestId);
    // The gallery UI can act on a slightly stale requestId while a newer request
    // for the same wall is already pending. In that case, apply the decision to
    // the current wall-scoped pending request instead of silently dropping it.
    // TO-DO review if the assumption of gallery stalness is trulye correct
    if (!pending) {
        const latestRequestId = pendingBindOverrideByWall.get(data.wallId);
        if (latestRequestId) {
            pending = clearPendingBindOverride(latestRequestId);
        }
    }
    if (!pending) return;
    if (pending.wallId !== data.wallId) return;

    if (!data.allow) {
        sendBindOverrideResult(pending.requesterPeerId, {
            type: 'bind_override_result',
            requestId: pending.requestId,
            wallId: pending.wallId,
            allow: false,
            reason: 'denied'
        });
        return;
    }

    void (async () => {
        const result = await performLiveBind(
            pending.wallId,
            pending.projectId,
            pending.commitId,
            pending.slideId
        );
        sendBindOverrideResult(pending.requesterPeerId, {
            type: 'bind_override_result',
            requestId: pending.requestId,
            wallId: pending.wallId,
            allow: result.ok,
            reason: result.ok
                ? 'approved'
                : result.error === 'unknown_wall'
                  ? 'unknown_wall'
                  : 'invalid'
        });
    })();
});

handlers.set('unbind_wall', ({ data }) => {
    void (async () => {
        if (await isWallTargetedBySignage(data.wallId)) {
            process.__SIGNAGE_RESUME_WALL__?.(data.wallId);
            return;
        }
        cancelWallUnbindGrace(data.wallId);
        unbindWall(data.wallId);
        hydrateWallNodes(data.wallId);
        broadcastToControllersByWallRaw(
            data.wallId,
            JSON.stringify({ type: 'hydrate', layers: [] } satisfies GSMessage)
        );
        notifyControllers(data.wallId, false);
        await dbCol.walls.updateByWallId(data.wallId, {
            boundProjectId: null,
            boundCommitId: null,
            boundSlideId: null,
            boundSource: null
        });
        broadcastWallBindingToEditors(data.wallId);
        broadcastWallBindingToGalleries(data.wallId);
        broadcastWallNodeCountToEditors(data.wallId);
        console.log(`[WS] Wall ${data.wallId} unbound`);
    })();
});

handlers.set('video_play', ({ data, scopeId }) => {
    if (scopeId === null) return;
    if (!shouldApplyPlaybackCommand(scopeId, data.numericId, data.issuedAt)) return;
    const layer = scopedState.get(scopeId)?.layers.get(data.numericId);
    if (layer?.type === 'video') {
        const leadMs = estimatePlaybackLeadMs(scopeId);
        layer.playback.status = 'playing';
        layer.playback.anchorServerTime = Date.now() + leadMs;
        registerActiveVideo(data.numericId, scopeId, layer);
        sendVideoSyncToRelevantWalls(data.numericId, scopeId, layer.playback, {
            criticalToWalls: true
        });
    }
});

handlers.set('video_pause', ({ data, scopeId }) => {
    if (scopeId === null) return;
    if (!shouldApplyPlaybackCommand(scopeId, data.numericId, data.issuedAt)) return;
    const layer = scopedState.get(scopeId)?.layers.get(data.numericId);
    if (layer?.type === 'video' && layer.playback.status === 'playing') {
        let elapsed = (Date.now() - layer.playback.anchorServerTime) / 1000;
        if (elapsed < 0) elapsed = 0;

        layer.playback.status = 'paused';
        layer.playback.anchorMediaTime += elapsed;
        layer.playback.anchorServerTime = 0;

        unregisterActiveVideo(data.numericId, scopeId);
        sendVideoSyncToRelevantWalls(data.numericId, scopeId, layer.playback, {
            criticalToWalls: true
        });
    }
});

handlers.set('video_seek', ({ data, scopeId }) => {
    if (scopeId === null) return;
    if (!shouldApplyPlaybackCommand(scopeId, data.numericId, data.issuedAt)) return;
    const layer = scopedState.get(scopeId)?.layers.get(data.numericId);
    if (layer?.type === 'video') {
        layer.playback.status = 'paused';
        layer.playback.anchorMediaTime = data.mediaTime;
        layer.playback.anchorServerTime = 0;

        unregisterActiveVideo(data.numericId, scopeId);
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
            const validated = validatePortalToken(parsed.proof.portalToken, 'control');
            if (validated && validated.wallId === pending.hello.wallId) {
                resolvedAuth.portal = { wallId: validated.wallId };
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
