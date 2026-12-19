import { createFileRoute } from '@tanstack/react-router';
import { defineHooks, setWebSocketHooks } from 'crossws';

import { buildInfo } from '~/lib/buildInfo';
import {
    activeVideos,
    allEditors,
    broadcastAssetToEditorsByProject,
    broadcastToEditors,
    broadcastToScope,
    broadcastToWallsBinary,
    broadcastVideoSyncBatchToWalls,
    editorsByScope,
    getOrCreateScope,
    internScope,
    invalidateHydrateCache,
    logPeerCounts,
    markIncomingBinary,
    markIncomingJson,
    peers,
    reapStalePeers,
    resolveScopeId,
    saveScope,
    seedScopeFromDb,
    sendJSON,
    scopeLabel,
    scopedState,
    touchPing,
    unregisterPeer,
    wallsByWallId,
    type PeerEntry
} from '~/lib/busState';
import { closeAssetChangeStream, watchAssetsForEditors } from '~/lib/busState.assets';
import { reconcileCanvases } from '~/lib/busState.persistence';
import { persistDirtyProjectContexts } from '~/lib/busState.projectContext';
import { markScopeDirty } from '~/lib/scopePersistence';
import { STUDIO_READY, STUDIO_EDIT, readReady } from '~/lib/studioWire';
import { probeActive, timingPong } from '~/lib/timingProbe';
import { GSMessageSchema, makeScopeLabel, type GSMessage } from '~/lib/types';
import { WALL_MOVE, anchorMotion } from '~/lib/wallMotion';
import { logAuditDenied } from '~/server/audit';
import {
    editorProjectPermissions,
    enforceWsHandshakeRateLimit,
    enforceWsRateLimit,
    isWsMessageAuthorized,
    wsRateLimitStrikes
} from '~/server/bus/bus.authz';
import {
    applyDecision,
    broadcastProjectsChanged,
    broadcastWallBindingToEditors,
    broadcastWallBindingToGalleries,
    broadcastWallNodeCountToEditors
} from '~/server/bus/bus.binding';
import { clearPendingHelloAuth } from '~/server/bus/bus.crypto';
import { pendingHelloAuthByPeer } from '~/server/bus/bus.crypto';
import {
    dispatchOrdered,
    handlers,
    handleHello,
    handleHelloAuth,
    handleSwitchScope
} from '~/server/bus/bus.handlers';
import { handleEditorScopeVacated, recomputePeerAuthContexts } from '~/server/bus/bus.peers';
import { relayScope } from '~/server/bus/bus.relay';
import { withdrawRequesterBindOverrides } from '~/server/bus/bus.takeover';
import { getCluster } from '~/server/cluster/access';
import { dbCol } from '~/server/collections';
import { markDeviceDisconnectedById } from '~/server/devices';
import { canvasFor, storeLayer } from '~/server/yjs/canvasBridge';

// ── Binary opcodes ──────────────────────────────────────────────────────────

const OP = {
    SPATIAL_MOVE: 0x05,
    CLOCK_PING: 0x08,
    CLOCK_PONG: 0x09,
    // Reserved for future binary migration of JSON message types:
    UPSERT_LAYER: 0x10,
    DELETE_LAYER: 0x11,
    VIDEO_PLAY: 0x12,
    VIDEO_PAUSE: 0x13,
    VIDEO_SEEK: 0x14,
    VIDEO_SYNC: 0x15
} as const;

const probes = new Map<
    string,
    { readAt: number; until: number; verifiedAt: number; launch: string }
>();
function probing(wallId: string) {
    const now = Date.now();
    let state = probes.get(wallId);
    if (!state || now - state.readAt >= 2000) {
        const next = {
            readAt: now,
            launch: state?.launch ?? '',
            until: state?.until ?? 0,
            verifiedAt: state?.verifiedAt ?? 0
        };
        state = next;
        probes.set(wallId, next);
        void dbCol.walls
            .findOne({ wallId })
            .then((wall) => {
                next.verifiedAt = Date.now();
                next.launch = wall?.launchId ?? '';
                next.until = probeActive(wall, Date.now()) ? wall!.timingProbe!.until : 0;
            })
            .catch(() => {
                next.until = 0;
            });
        for (const [id, p] of probes) if (now - p.readAt > 30000) probes.delete(id);
    }
    return state.until > now && now - state.verifiedAt < 5000 ? state : null;
}
const pongBuf = new ArrayBuffer(25);
const pongView = new DataView(pongBuf);
pongView.setUint8(0, OP.CLOCK_PONG);

// ── Utilities ───────────────────────────────────────────────────────────────

function hasType(raw: unknown): raw is { type: string; [k: string]: unknown } {
    return (
        typeof raw === 'object' &&
        raw !== null &&
        typeof (raw as Record<string, unknown>).type === 'string'
    );
}

function toArrayBufferView(data: Uint8Array | Buffer): ArrayBuffer {
    const out = new Uint8Array(data.byteLength);
    out.set(data);
    return out.buffer;
}

function firstNonWhitespaceByte(data: Uint8Array): number | null {
    for (let i = 0; i < data.byteLength; i++) {
        const c = data[i];
        if (c === 0x09 || c === 0x0a || c === 0x0d || c === 0x20) continue;
        return c;
    }
    return null;
}

function hasAnyAuthenticatedActor(entry: PeerEntry): boolean {
    return Boolean(
        entry.meta.authContext?.user ||
        entry.meta.authContext?.device ||
        entry.meta.authContext?.portal
    );
}

function isControllerDevice(entry: PeerEntry): boolean {
    return entry.meta.authContext?.device?.kind === 'controller';
}

function isControllerPortal(entry: PeerEntry): boolean {
    return Boolean(entry.meta.authContext?.portal?.wallId);
}

function isWallDevice(entry: PeerEntry): boolean {
    return entry.meta.authContext?.device?.kind === 'wall';
}

function getScopeProjectId(scopeId: number | null): string | null {
    if (scopeId === null) return null;
    return scopedState.get(scopeId)?.projectId ?? null;
}

function getCachedEditorPermissionForBinary(entry: PeerEntry, projectId: string) {
    if (entry.meta.specimen !== 'editor') return null;
    const cached = editorProjectPermissions.get(entry.peer.id);
    if (!cached || cached.projectId !== projectId) return null;
    return { canView: cached.canView, canEdit: cached.canEdit };
}

// ── Binary message handler ──────────────────────────────────────────────────

function handleBinary(peer: import('crossws').Peer, rawData: ArrayBuffer) {
    markIncomingBinary();
    const view = new DataView(rawData);
    const opcode = view.getUint8(0);
    const senderEntry = peers.get(peer.id);
    if (!senderEntry) return;

    if (opcode === STUDIO_READY) {
        if (
            rawData.byteLength === 17 &&
            (senderEntry.meta.specimen === 'wall' || senderEntry.meta.specimen === 'controller')
        )
            void import('~/server/workspace/studioBus').then((m) =>
                m.prepared(senderEntry, readReady(rawData))
            );
        return;
    }
    if (opcode === STUDIO_EDIT) {
        if (
            senderEntry.meta.specimen !== 'editor' ||
            rawData.byteLength < 5 ||
            rawData.byteLength > 50000
        )
            return;
        const start = 3 + view.getUint16(1);
        if (start > 1024 || start >= rawData.byteLength) return;
        void enforceWsRateLimit(peer, 'studio', { entry: senderEntry })
            .then(async (ok) => {
                if (!ok) return;
                const header = JSON.parse(
                    new TextDecoder().decode(new Uint8Array(rawData, 3, start - 3))
                );
                await (
                    await import('~/server/workspace/studioBus')
                ).studioMessage(senderEntry, {
                    ...header,
                    update: Buffer.from(rawData, start).toString('base64')
                });
            })
            .catch(() => {});
        return;
    }
    if (opcode === OP.CLOCK_PING) {
        if (!hasAnyAuthenticatedActor(senderEntry)) return;
        if (view.byteLength < 9) return;
        if (senderEntry.meta.specimen === 'wall')
            senderEntry.anchoredMotion = view.byteLength === 10 && view.getUint8(9) === WALL_MOVE;
        touchPing(peer.id);
        const t0 = view.getFloat64(1, true);
        const t1 = Date.now();
        const t2 = Date.now();
        pongView.setFloat64(1, t0, true);
        pongView.setFloat64(9, t1, true);
        pongView.setFloat64(17, t2, true);
        const probe =
            senderEntry.meta.specimen === 'wall' && isWallDevice(senderEntry)
                ? probing(senderEntry.meta.wallId)
                : null;
        peer.send(probe ? timingPong(pongBuf, probe.launch, probe.until) : pongBuf);
        return;
    }

    if (opcode === OP.SPATIAL_MOVE) {
        const senderScopeId = resolveScopeId(senderEntry.meta);
        if (senderScopeId === null) return;
        const projectId = getScopeProjectId(senderScopeId);
        if (!projectId) return;

        let allowed = false;
        if (senderEntry.meta.specimen === 'controller') {
            allowed = isControllerDevice(senderEntry) || isControllerPortal(senderEntry);
        } else if (senderEntry.meta.specimen === 'wall') {
            allowed = isWallDevice(senderEntry);
        } else if (senderEntry.meta.specimen === 'editor') {
            const perms = getCachedEditorPermissionForBinary(senderEntry, projectId);
            allowed = Boolean(perms?.canEdit);
        }
        if (!allowed) {
            console.warn(
                `[WS] Unauthorized binary SPATIAL_MOVE from peer ${peer.id} (${senderEntry.meta.specimen})`
            );
            void logAuditDenied({
                action: 'WS_MESSAGE_DENIED',
                reasonCode: 'WS_BINARY_UNAUTHORIZED',
                projectId,
                resourceType: 'ws_message',
                resourceId: 'SPATIAL_MOVE',
                authContext: senderEntry.meta.authContext,
                executionContext: {
                    surface: 'ws',
                    operation: 'binary:SPATIAL_MOVE',
                    peerId: peer.id,
                    details: { specimen: senderEntry.meta.specimen }
                }
            });
            return;
        }

        if (senderEntry.meta.specimen === 'editor') {
            // Motion has only compact addresses. Retired or uncommitted addresses
            // must never move a different entity on a remote screen.
            const scope = scopedState.get(senderScopeId);
            if (!scope || scope.retired || view.byteLength < 3) return;
            const count = view.getUint16(1, true);
            if (view.byteLength !== 3 + 30 * count) return;
            for (let i = 0; i < count; i++)
                if (!scope.layers.has(view.getUint16(3 + 30 * i, true))) return;
        }
        const editorEntries = editorsByScope.get(senderScopeId);
        if (editorEntries) {
            for (const entry of editorEntries) {
                if (entry !== senderEntry) entry.peer.send(rawData);
            }
        }

        // Relay to all walls in scope.
        // AABB spatial filtering disabled — see original bus.ts comment for context.
        const scope = scopedState.get(senderScopeId);
        const anchored =
            scope && senderEntry.meta.specimen === 'editor'
                ? anchorMotion(rawData, scope.layers, Date.now())
                : undefined;
        broadcastToWallsBinary(senderScopeId, rawData, anchored);
        relayScope(
            senderScopeId,
            rawData,
            undefined,
            undefined,
            anchored?.subarray(rawData.byteLength)
        );
    }
}

// ── JSON message dispatch ───────────────────────────────────────────────────

function dispatchJsonMessage(
    peer: import('crossws').Peer,
    data: Record<string, unknown>,
    rawText: string
) {
    if (!hasType(data)) {
        console.warn(`[WS] Invalid message from peer ${peer.id}: missing type`);
        return;
    }

    if (data.type === 'hello') {
        if (!enforceWsHandshakeRateLimit(peer, data.type)) return;
        void handleHello(peer, data).catch((err) => {
            console.error(`[WS] Hello handler failed for peer ${peer.id}:`, err);
        });
        return;
    }
    if (data.type === 'hello_auth') {
        if (!enforceWsHandshakeRateLimit(peer, data.type)) return;
        void handleHelloAuth(peer, data).catch((err) => {
            console.error(`[WS] Hello auth handler failed for peer ${peer.id}:`, err);
        });
        return;
    }
    if (data.type === 'switch_scope') {
        void handleSwitchScope(peer, data).catch((err) => {
            console.error(`[WS] switch_scope handler failed for peer ${peer.id}:`, err);
        });
        return;
    }

    const entry = peers.get(peer.id);
    if (!entry) {
        console.warn(`[WS] Message from unregistered peer ${peer.id}, ignoring`);
        return;
    }

    if (
        data.type === 'studio_ready' &&
        (entry.meta.specimen === 'wall' || entry.meta.specimen === 'controller')
    ) {
        void import('~/server/workspace/studioBus').then((m) => m.prepared(entry, data.id));
        return;
    }
    if (data.type === 'studio' && entry.meta.specimen === 'editor') {
        void enforceWsRateLimit(peer, 'studio', { entry })
            .then(async (ok) => {
                if (ok)
                    await (await import('~/server/workspace/studioBus')).studioMessage(entry, data);
            })
            .catch(() => {});
        return;
    }
    const handler = handlers.get(data.type);
    if (handler) {
        const scopeId = resolveScopeId(entry.meta);
        if (!isWsMessageAuthorized(entry, data, scopeId)) {
            console.warn(
                `[WS] Unauthorized message ${data.type} from peer ${peer.id} (${entry.meta.specimen})`
            );
            void logAuditDenied({
                action: 'WS_MESSAGE_DENIED',
                reasonCode: 'WS_JSON_UNAUTHORIZED',
                projectId: getScopeProjectId(scopeId),
                resourceType: 'ws_message',
                resourceId: data.type,
                authContext: entry.meta.authContext,
                executionContext: {
                    surface: 'ws',
                    operation: `json:${data.type}`,
                    peerId: peer.id,
                    details: { specimen: entry.meta.specimen }
                }
            });
            // A refused Show on wall is still answered, so the Gallery can say why (GAL-20).
            if (data.type === 'bind_wall' && typeof data.requestId === 'string')
                sendJSON(peer, {
                    type: 'bind_wall_result',
                    requestId: data.requestId,
                    wallId: String(data.wallId ?? ''),
                    ok: false,
                    reason: 'not_allowed'
                });
            return;
        }
        void enforceWsRateLimit(peer, data.type, { entry }).then((allowed) => {
            if (!allowed) return;
            try {
                dispatchOrdered(handler, { entry, data, scopeId, rawText });
            } catch (handlerError) {
                console.error('[WS] Handler error after rate-limit check:', handlerError);
            }
        });
    }
}

// ── WebSocket Hooks ─────────────────────────────────────────────────────────

let retiring = false;
const openPeers = new Map<string, import('crossws').Peer>();
const pendingHandshakeTimers = new Map<string, ReturnType<typeof setTimeout>>();

function cleanupPeer(peerId: string) {
    openPeers.delete(peerId);
    const handshakeTimer = pendingHandshakeTimers.get(peerId);
    if (handshakeTimer) {
        clearTimeout(handshakeTimer);
        pendingHandshakeTimers.delete(peerId);
    }

    wsRateLimitStrikes.delete(peerId);
    editorProjectPermissions.delete(peerId);
    clearPendingHelloAuth(peerId);
    // A requester that leaves withdraws its takeover requests; the room's prompt goes at once.
    withdrawRequesterBindOverrides(peerId);

    const meta = unregisterPeer(peerId);
    // A rolling restart is not a wall unbind or a user leaving the editor.
    if (retiring) return;
    const disconnectedDeviceId = meta?.authContext?.device?.id;
    if (typeof disconnectedDeviceId === 'string') {
        void markDeviceDisconnectedById(disconnectedDeviceId);
    }
    if (meta?.specimen === 'editor' && meta.scope?.scopeId !== undefined) {
        handleEditorScopeVacated(meta.scope.scopeId);
    }
    // Screens going away never end a presentation (GAL-56): a reload or power cut leaves the
    // binding in place, and the wall picks it up again when its screens return.
    if (meta?.specimen === 'wall') {
        broadcastWallNodeCountToEditors(meta.wallId);
        broadcastWallBindingToEditors(meta.wallId);
        broadcastWallBindingToGalleries(meta.wallId);
    }
    logPeerCounts();
}

const hooks = defineHooks({
    open(peer) {
        if (retiring) {
            peer.close(1012, 'Gateway restarting');
            return;
        }
        openPeers.set(peer.id, peer);
        // crossws exposes a WebSocket facade whose native Bun binaryType setter
        // cannot be called through its proxy. message() already normalizes both
        // ArrayBuffer and Buffer/Uint8Array, so no setter is necessary here.
        const timer = setTimeout(() => {
            pendingHandshakeTimers.delete(peer.id);
            if (!peers.has(peer.id)) {
                const pending = pendingHelloAuthByPeer.get(peer.id);
                console.warn(
                    '[WS] Peer timed out during handshake',
                    JSON.stringify({
                        peerId: peer.id,
                        phase: pending ? 'challenge-issued' : 'hello-not-received',
                        specimen: pending?.hello.specimen ?? null
                    })
                );
                try {
                    peer.close();
                } catch {}
            }
        }, 15_000);
        pendingHandshakeTimers.set(peer.id, timer);

        peer.send(
            JSON.stringify({
                type: 'server_hello',
                commit: buildInfo.commitSha,
                builtAt: buildInfo.builtAt
            } satisfies GSMessage)
        );
        console.log(`[WS] Peer ${peer.id} connected`);
    },

    close(peer) {
        cleanupPeer(peer.id);
    },

    message(peer, message) {
        if (retiring) return;
        const raw = message.rawData;
        const knownPeer = peers.get(peer.id);
        if (knownPeer) {
            const specimen = knownPeer.meta.specimen;
            if (specimen === 'editor' || specimen === 'wall') {
                touchPing(peer.id);
            }
        }

        // ── Binary fast-path (ArrayBuffer) ───────────────────────────
        if (raw instanceof ArrayBuffer) {
            handleBinary(peer, raw);
            return;
        }

        // ── Mixed Buffer/Uint8Array path (text or binary) ────────────
        if (raw instanceof Buffer || raw instanceof Uint8Array) {
            const first = firstNonWhitespaceByte(raw);
            const looksLikeJson = first === 0x7b || first === 0x5b;

            if (!looksLikeJson) {
                handleBinary(peer, toArrayBufferView(raw));
                return;
            }

            const rawText = message.text();
            try {
                const data = JSON.parse(rawText);
                markIncomingJson();
                dispatchJsonMessage(peer, data, rawText);
            } catch (err) {
                // Fallback: run full Zod for diagnostic clarity
                try {
                    const reparsed = JSON.parse(rawText);
                    const result = GSMessageSchema.safeParse(reparsed);
                    if (!result.success) {
                        console.warn(
                            `[WS] Peer ${peer.id} sent invalid message:`,
                            result.error.issues
                        );
                    } else {
                        console.error(`[WS] Handler error for valid message:`, err);
                    }
                } catch {
                    console.error(`[WS] Unparseable message from peer ${peer.id}:`, err);
                }
            }
            return;
        }

        // ── JSON path (string payloads) ──────────────────────────────
        if (typeof raw === 'string') {
            try {
                const data = JSON.parse(raw);
                markIncomingJson();
                dispatchJsonMessage(peer, data, raw);
            } catch (err) {
                console.error(`[WS] Unparseable string message from peer ${peer.id}:`, err);
            }
        }
    }
});

// ── Route export ────────────────────────────────────────────────────────────

export const Route = createFileRoute('/bus')({
    server: {
        handlers: {
            GET: async ({ request }) => {
                // TanStack can rebuild the response before Nitro handles the upgrade.
                setWebSocketHooks(request, hooks);
                return Object.assign(
                    new Response('WebSocket upgrade is required.', { status: 426 }),
                    { crossws: hooks }
                );
            }
        }
    }
});

// ── Process bridges ─────────────────────────────────────────────────────────

process.__BROADCAST_EDITORS__ = (data: unknown) => {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    for (const entry of allEditors) {
        entry.peer.send(payload);
    }
};

process.__BROADCAST_ASSET_ADDED__ = (projectId: string, asset: Record<string, unknown>) => {
    broadcastAssetToEditorsByProject(projectId, asset);
};

process.__BROADCAST_WALL_BINDING_CHANGED__ = (wallId: string) => {
    broadcastWallBindingToEditors(wallId);
    broadcastWallBindingToGalleries(wallId);
};

// An operator answered a signage takeover over HTTP; the requester's gateway binds or tells them.
process.__SIGNAGE_TAKEOVER_DECIDED__ = (input) => {
    const decision = { ...input, approver: 'operator' as const };
    getCluster()?.relay({ kind: 'decision', ...decision });
    applyDecision(decision);
};

process.__BROADCAST_PROJECTS_CHANGED__ = (projectId?: string) => {
    broadcastProjectsChanged(projectId);
    process.__SIGNAGE_CONFIG_CHANGED__?.();
};

process.__DISCONNECT_DEVICE__ = (deviceId: string, local = false) => {
    if (!local && deviceId.trim())
        getCluster()?.relay({ kind: 'device_control', deviceId, action: 'disconnect' });
    const normalized = deviceId.trim();
    if (!normalized) return 0;
    let closed = 0;
    for (const entry of peers.values()) {
        const peerDeviceId = entry.meta.authContext?.device?.id;
        if (peerDeviceId !== normalized) continue;
        try {
            entry.peer.close();
            closed += 1;
        } catch {
            // no-op
        }
    }
    return closed;
};

process.__BUS_RECOMPUTE_AUTH_CONTEXT__ = async (input?: { email?: string; projectId?: string }) => {
    return recomputePeerAuthContexts(input ?? {});
};

process.__REBOOT_WALL__ = (wallId: string, node?: { c: number; r: number }) => {
    const peersForWall = wallsByWallId.get(wallId);
    if (!peersForWall || peersForWall.size === 0) return 0;
    const payload = JSON.stringify({ type: 'reboot' } satisfies GSMessage);
    let sent = 0;
    for (const entry of peersForWall) {
        if (entry.meta.specimen !== 'wall') continue;
        if (node && (entry.meta.col !== node.c || entry.meta.row !== node.r)) continue;
        entry.peer.send(payload);
        sent += 1;
    }
    return sent;
};

process.__REBOOT_DEVICE__ = (deviceId: string, publicKey?: string, local = false) => {
    if (!local && deviceId.trim())
        getCluster()?.relay({ kind: 'device_control', deviceId, publicKey, action: 'reboot' });
    const normalized = deviceId.trim();
    if (!normalized) return 0;
    const payload = JSON.stringify({ type: 'reboot', immediate: true } satisfies GSMessage);
    let sent = 0;
    for (const entry of peers.values()) {
        const peerDeviceId = entry.meta.authContext?.device?.id;
        if (peerDeviceId !== normalized) continue;
        entry.peer.send(payload);
        sent += 1;
    }

    // Enrollment flow keeps device sockets in pending-hello until after auth.
    // Match those peers by device public key so they can reboot immediately.
    const normalizedKey = typeof publicKey === 'string' ? publicKey.trim() : '';
    if (normalizedKey) {
        for (const pending of pendingHelloAuthByPeer.values()) {
            if (pending.hello.devicePublicKey !== normalizedKey) continue;
            try {
                pending.peer.send(payload);
                sent += 1;
            } catch {
                // no-op
            }
        }
    }

    return sent;
};

process.__YJS_UPSERT_LAYER__ = async (payload) => {
    try {
        const { projectId, commitId, slideId, layerId, textHtml, textState, textFormat } = payload;
        const scopeId = internScope(projectId, commitId, slideId);
        const scope = getOrCreateScope(scopeId, projectId, commitId, slideId);
        if (!canvasFor(scope)) await seedScopeFromDb(scopeId);
        if (scopedState.get(scopeId) !== scope || scope.retired || !canvasFor(scope)) return false;
        const existing = scope.layers.get(layerId);
        // A projection cannot create a layer or restore stale geometry after deletion.
        if (existing?.type !== 'text') return true;
        const nextLayer = { ...existing, textHtml, textState, textFormat };
        storeLayer(scope, nextLayer);
        markScopeDirty(scope);
        invalidateHydrateCache(scopeId);
        const message = {
            type: 'upsert_layer',
            origin: 'yjs:sync',
            layer: nextLayer
        } satisfies GSMessage;
        broadcastToScope(scopeId, message);

        return true;
    } catch (error) {
        console.error('[WS] YJS upsert bridge failed:', error);
        return false;
    }
};

// ── Background loops ────────────────────────────────────────────────────────

if (process.__VSYNC_INTERVAL__) clearInterval(process.__VSYNC_INTERVAL__);
process.__VSYNC_INTERVAL__ = setInterval(() => {
    const now = Date.now();
    const batch: Array<{
        numericId: number;
        scopeId: number;
        playback: {
            status: 'playing' | 'paused';
            anchorMediaTime: number;
            anchorServerTime: number;
        };
    }> = [];

    for (const [key, { scopeId, layer }] of activeVideos) {
        if (layer.type !== 'video' || !layer.playback || layer.playback.status !== 'playing') {
            activeVideos.delete(key);
            continue;
        }

        const duration = layer.duration;
        if (duration <= 0) continue;

        const elapsed = Math.max(0, (now - layer.playback.anchorServerTime) / 1000);
        const expected = layer.playback.anchorMediaTime + elapsed;

        if (expected >= duration) {
            if (layer.loop ?? true) {
                layer.playback.anchorMediaTime = !duration ? 0 : expected % duration;
                layer.playback.anchorServerTime = now;
            } else {
                layer.playback.status = 'paused';
                layer.playback.anchorMediaTime = duration;
                layer.playback.anchorServerTime = 0;
                activeVideos.delete(key);
            }

            batch.push({ numericId: layer.numericId, scopeId, playback: { ...layer.playback } });
        }
    }

    if (batch.length > 0) broadcastVideoSyncBatchToWalls(batch);
}, 500);

const canvasTimers = process as typeof process & { __canvasTimer?: ReturnType<typeof setInterval> };
clearInterval(canvasTimers.__canvasTimer);
let checkingCanvas = false;
canvasTimers.__canvasTimer = setInterval(() => {
    if (checkingCanvas) return;
    checkingCanvas = true;
    void reconcileCanvases()
        .catch((e) => console.warn('[Canvas] Could not reconcile', e))
        .finally(() => {
            checkingCanvas = false;
        });
}, 2000).unref();
const AUTO_SAVE_INTERVAL = 30_000;

if (process.__AUTO_SAVE_INTERVAL__) clearInterval(process.__AUTO_SAVE_INTERVAL__);
process.__AUTO_SAVE_INTERVAL__ = setInterval(() => {
    for (const [scopeId, scope] of scopedState) {
        if (scope.dirty && !scope.retired) {
            saveScope(scopeId, 'Auto-save', true).then((result) => {
                if (result.success) {
                    broadcastToEditors(scopeId, {
                        type: 'stage_save_response',
                        success: true,
                        commitId: result.commitId
                    });
                } else {
                    console.error(
                        `[Bus] Auto-save failed for scope ${scopeLabel(scopeId)}:`,
                        result.error
                    );
                }
            });
        }
    }

    // Project-scoped state rides the same tick. Independent of scopes: a
    // project can be dirty while every one of its slides is clean.
    void persistDirtyProjectContexts().catch((err) => {
        console.error('[Bus] Auto-save failed for project contexts:', err);
    });
}, AUTO_SAVE_INTERVAL);

if (process.__REAPER_INTERVAL__) clearInterval(process.__REAPER_INTERVAL__);
process.__REAPER_INTERVAL__ = setInterval(() => {
    reapStalePeers(cleanupPeer);
}, 10_000);

const lifecycle = process as typeof process & { __stopVizzyBus?: () => Promise<void> };
// Readiness probes can load the shared bus helpers without loading this route.
// Keep the stream and its shutdown hook on the same lifecycle.
watchAssetsForEditors();
lifecycle.__stopVizzyBus = async () => {
    retiring = true;
    for (const timer of pendingHandshakeTimers.values()) clearTimeout(timer);
    pendingHandshakeTimers.clear();
    for (const peer of openPeers.values()) {
        try {
            peer.close(1012, 'Gateway restarting');
        } catch {
            console.warn('[WS] Peer already closing during shutdown');
        }
    }
    openPeers.clear();
    clearInterval(canvasTimers.__canvasTimer);
    clearInterval(process.__VSYNC_INTERVAL__);
    clearInterval(process.__AUTO_SAVE_INTERVAL__);
    clearInterval(process.__REAPER_INTERVAL__);
    const projected = await process.__flushVizzyText?.();
    const saves = [...scopedState]
        .filter(([, s]) => s.dirty && !s.retired)
        .map(async ([id]) => {
            const result = await saveScope(id, 'Auto-save', true);
            if (!result.success) throw Error('Final scope save failed');
        });
    const results = await Promise.allSettled([
        ...saves,
        persistDirtyProjectContexts(),
        closeAssetChangeStream()
    ]);
    if (projected === false || results.some((r) => r.status === 'rejected'))
        throw Error('Final bus flush failed');
};
if (import.meta.hot) {
    import.meta.hot.dispose(() => {
        if (process.__VSYNC_INTERVAL__) clearInterval(process.__VSYNC_INTERVAL__);
        if (process.__AUTO_SAVE_INTERVAL__) clearInterval(process.__AUTO_SAVE_INTERVAL__);
        if (process.__REAPER_INTERVAL__) clearInterval(process.__REAPER_INTERVAL__);
    });
}
