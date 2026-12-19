'use client';
import { throttle, Throttler } from '@tanstack/pacer';
import { toast } from 'sonner';

import { BusClient } from './busClient';
import { changedFields, rebaseDraft } from './canvasFields';
import { editorHistoryId } from './editorHistory';
import { PlaybackClock } from './playbackTiming';
import { type ConnectionStatus } from './reconnectingWs';
import { SaveTracker } from './saveTracker';
import { SlideDrafts } from './slideDrafts';
import { SlideUpdates } from './slideUpdates';
import { GSMessageSchema, type GSMessage, type Layer, type LayerWithEditorState } from './types';

/** How often the local pointer is put on the wire while it keeps moving. */
export const POINTER_BROADCAST_INTERVAL_MS = 100;
/**
 * Repeat rate for a pointer that is resting on the stage. Movement alone would
 * stop the throttle firing, and peers would age out someone who is simply
 * holding still over the thing they are talking about.
 */
export const POINTER_HEARTBEAT_INTERVAL_MS = 1000;

type SaveResponseCallback = (data: Extract<GSMessage, { type: 'stage_save_response' }>) => void;
type ServerMessageCallback = (data: GSMessage) => void;
type BinaryMessageCallback = (
    id: number,
    cx: number,
    cy: number,
    width: number,
    height: number,
    scaleX: number,
    scaleY: number,
    rotation: number
) => void;
type PlaybackCallback = (
    id: number,
    playback: Extract<Layer, { type: 'video' }>['playback']
) => void;
type PointerCallback = (data: Extract<GSMessage, { type: 'pointer' }>) => void;
type ConnectionStatusCallback = (status: ConnectionStatus) => void;
/** The server's takeover request: asked (with its expiry), then its result (decision 93). */
export type BindOverrideCallback = (
    data: Extract<GSMessage, { type: 'bind_override_pending' | 'bind_override_result' }>
) => void;

/** How long to wait for the server to confirm a layer reached the commit. */
const LAYER_CREATE_ACK_TIMEOUT_MS = 15_000;

export class EditorEngine {
    private bus: BusClient;
    private pendingLayerCreates = new Map<
        string,
        { numericId: number; timer: ReturnType<typeof setTimeout> }
    >();
    private messageCallbacks = new Set<ServerMessageCallback>();
    private binaryCallbacks = new Set<BinaryMessageCallback>();
    private playbackCallbacks = new Set<PlaybackCallback>();
    private playbackStates = new Map<number, Extract<Layer, { type: 'video' }>['playback']>();
    public readonly slideUpdates = new SlideUpdates();
    private pointerCallbacks = new Set<PointerCallback>();
    private readonly saves = new SaveTracker();
    private saveCallbacks = new Set<SaveResponseCallback>();
    private connectionStatusCallbacks = new Set<ConnectionStatusCallback>();
    private bindOverrideCallbacks = new Set<BindOverrideCallback>();
    private bufferedHydration: Extract<GSMessage, { type: 'hydrate' }> | null = null;
    private hydrateResolver: ((data: Extract<GSMessage, { type: 'hydrate' }>) => void) | null =
        null;
    private clock = new PlaybackClock();
    private pingTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly identities = new Map<number, string>();
    private retired = new Set<number>();
    addressReserved(id: number) {
        return this.retired.has(id);
    }
    private readonly offline = new SlideDrafts<{ base: Layer; local: Layer; entityId?: string }>();
    private get drafts() {
        return this.offline.rows;
    }
    private readonly warnPending = (event: BeforeUnloadEvent) => {
        if (this.offline.size) {
            event.preventDefault();
        }
    };
    private readonly projected = new Map<number, Layer>();
    private currentProjectId: string | null = null;
    private currentCommitId: string | null = null;
    private currentSlideId: string | null = null;

    private constructor() {
        if (typeof window !== 'undefined')
            window.addEventListener('beforeunload', this.warnPending);
        this.bus = new BusClient({
            auth: { kind: 'editor' },
            onOpen: () => {
                console.log('Editor Engine: Connected to Server');
                this.clock.reconnect();
                if (this.pingTimer) clearTimeout(this.pingTimer);

                // Re-join the scope if we were already in one (reconnection case)
                if (this.currentProjectId && this.currentCommitId && this.currentSlideId) {
                    this.joinScope(
                        this.currentProjectId,
                        this.currentCommitId,
                        this.currentSlideId
                    );
                }
            },
            onMessage: (event) => this.handleMessage(event)
        });

        this.bus.onSocketStateChange((status) => {
            this.connectionStatusCallbacks.forEach((cb) => cb(status));
        });
        this.bus.onReady(() => {
            this.startClockSync();
            if (!this.currentProjectId || !this.currentCommitId || !this.currentSlideId) return;
            this.sendJSON({
                type: 'switch_scope',
                historyId: editorHistoryId(),
                projectId: this.currentProjectId,
                commitId: this.currentCommitId,
                slideId: this.currentSlideId
            });
            if (this.boundWallId) {
                const requestId = this.makeBindRequestId();
                this.lastBindRequestId = requestId;
                this.sendJSON({
                    type: 'request_bind_wall',
                    requestId,
                    wallId: this.boundWallId,
                    projectId: this.currentProjectId,
                    commitId: this.currentCommitId,
                    slideId: this.currentSlideId
                });
            }
        });
    }

    /** Access the underlying WebSocket (changes on each reconnect) */
    public get ws(): WebSocket {
        return this.bus.ws;
    }

    private handleMessage(event: MessageEvent) {
        // --- BINARY FAST-PATH PARSER ---
        if (event.data instanceof ArrayBuffer) {
            const view = new DataView(event.data);
            const opcode = view.getUint8(0);

            if (opcode === 0x09) {
                const t0 = view.getFloat64(1, true);
                const t1 = view.getFloat64(9, true);
                const t2 = view.getFloat64(17, true);
                this.handlePong({ t0, t1, t2 });
                return;
            }

            if (opcode === 0x05) {
                const count = view.getUint16(1, true);
                let offset = 3;
                for (let i = 0; i < count; i++) {
                    const id = view.getUint16(offset, true);
                    const cx = view.getFloat32(offset + 2, true);
                    const cy = view.getFloat32(offset + 6, true);
                    const width = view.getFloat32(offset + 10, true);
                    const height = view.getFloat32(offset + 14, true);
                    const scaleX = view.getFloat32(offset + 18, true);
                    const scaleY = view.getFloat32(offset + 22, true);
                    const rotation = view.getFloat32(offset + 26, true);
                    if (!this.isLocalUpload(id)) {
                        this.binaryCallbacks.forEach((cb) =>
                            cb(id, cx, cy, width, height, scaleX, scaleY, rotation)
                        );
                    }
                    offset += 30;
                }
            }
            return;
        }

        // --- JSON SLOW-PATH ---
        if (typeof event.data === 'string') {
            let data: GSMessage;
            try {
                data = GSMessageSchema.parse(JSON.parse(event.data));
            } catch (err) {
                console.warn('[EditorEngine] Failed to parse message:', err, event.data);
                return;
            }

            if (data.type === 'hydrate') {
                this.identities.clear();
                this.retired = new Set(data.retired);
                for (const [id, entity] of Object.entries(data.identities ?? {}))
                    this.identities.set(Number(id), entity);
                this.projected.clear();
                for (const layer of data.layers)
                    this.projected.set(layer.numericId, structuredClone(layer));
                for (const [id, draft] of this.drafts) {
                    const merged =
                        draft.entityId && draft.entityId !== this.identities.get(id)
                            ? null
                            : rebaseDraft(draft.base, draft.local, this.projected.get(id));
                    this.drafts.delete(id);
                    if (!merged) {
                        toast.error('Skipped an offline edit because the layer changed.');
                        continue;
                    }
                    if (
                        !this.sendJSON({
                            type: 'upsert_layer',
                            origin: 'editor:reconnect',
                            layer: merged
                        })
                    )
                        break;
                    data.layers = data.layers.map((row) => (row.numericId === id ? merged : row));
                }
            } else if (data.type === 'upsert_layer') {
                if (data.entityId) this.identities.set(data.layer.numericId, data.entityId);
                this.projected.set(data.layer.numericId, structuredClone(data.layer));
            } else if (data.type === 'delete_layer') {
                this.retired.add(data.numericId);
                this.projected.delete(data.numericId);
            }

            if (data.type === 'video_sync' || data.type === 'video_seek') {
                const nextPlayback = data.playback ??
                    this.playbackStates.get(data.numericId) ?? {
                        status: 'paused',
                        anchorMediaTime: data.type === 'video_seek' ? data.mediaTime : 0,
                        anchorServerTime: 0
                    };
                this.playbackStates.set(data.numericId, nextPlayback);
                this.playbackCallbacks.forEach((cb) => cb(data.numericId, nextPlayback));
                return;
            }

            if (data.type === 'pointer') {
                // Kept off the generic channel: subscribing there consumes any
                // buffered hydrate, and presence must never disturb loading.
                this.pointerCallbacks.forEach((cb) => cb(data));
                return;
            }

            if (data.type === 'stage_save_response') {
                if (this.saves.accept(data.requestId)) this.saveCallbacks.forEach((cb) => cb(data));
                return;
            }

            if (data.type === 'slide_update_response') {
                this.slideUpdates.settle(data.requestId, data.success);
                return;
            }

            if (data.type === 'bind_override_pending' || data.type === 'bind_override_result') {
                this.bindOverrideCallbacks.forEach((cb) => cb(data));
                return;
            }

            if (data.type === 'auth_denied') {
                toast.error(
                    data.reason === 'editing_held'
                        ? 'Editing is paused while stored slides are updated. Try again shortly.'
                        : 'Session expired. Reconnect after signing in again.'
                );
                return;
            }

            if (data.type === 'transform_history_notice') {
                toast.info(
                    data.reason === 'empty'
                        ? 'No more saved changes in this history.'
                        : 'Skipped this change because its target changed, was removed or is locked.'
                );
                return;
            }
            if (data.type === 'layer_create_response') {
                if (data.success && data.entityId)
                    this.identities.set(data.numericId, data.entityId);
                this.settleLayerCreate(data);
                return;
            }

            if (data.type === 'hydrate') {
                this.bufferedHydration = data;
                data.layers.forEach((l) => {
                    if (l.type === 'video' && l.playback && !this.playbackStates.has(l.numericId))
                        this.playbackStates.set(l.numericId, l.playback);
                });
                if (this.hydrateResolver) {
                    this.hydrateResolver(data);
                    this.hydrateResolver = null;
                }
            }

            this.messageCallbacks.forEach((cb) => cb(data));
        }
    }

    /**
     * Resolve a pending layer creation. A failed write means the layer exists
     * only in this browser, so we tell the user and reload the slide rather
     * than let them keep editing something that was never saved.
     */
    private settleLayerCreate(
        response: Extract<GSMessage, { type: 'layer_create_response' }>
    ): void {
        const pending = this.pendingLayerCreates.get(response.createRequestId);
        if (!pending) return; // Ignore responses for a scope that has been left.
        if (pending) {
            clearTimeout(pending.timer);
            this.pendingLayerCreates.delete(response.createRequestId);
        }
        if (response.success) return;

        toast.error(
            response.error ??
                `Layer ${response.numericId} was not saved. Reloading the slide to avoid losing work.`
        );
        this.sendJSON({ type: 'rehydrate_please' });
    }

    /** Track a layer creation until the server confirms it reached the commit. */
    private trackLayerCreate(createRequestId: string, numericId: number): void {
        const timer = setTimeout(() => {
            this.failLayerCreate(
                createRequestId,
                `Layer ${numericId} was not confirmed as saved. Reloading the slide to avoid losing work.`
            );
        }, LAYER_CREATE_ACK_TIMEOUT_MS);
        this.pendingLayerCreates.set(createRequestId, { numericId, timer });
    }

    /** Abandon a pending creation and recover the slide from the server. */
    private failLayerCreate(createRequestId: string, message: string): void {
        const pending = this.pendingLayerCreates.get(createRequestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingLayerCreates.delete(createRequestId);
        toast.error(message);
        this.sendJSON({ type: 'rehydrate_please' });
    }

    public static getInstance(): EditorEngine {
        if (typeof window === 'undefined') {
            throw new Error('EditorEngine can only be used in the browser');
        }
        if (!window.__EDITOR_ENGINE__) {
            window.__EDITOR_ENGINE__ = new EditorEngine();
        }
        return window.__EDITOR_ENGINE__;
    }

    public destroy() {
        console.log('Editor Engine: Assassinating ghost instance...');
        if (this.pingTimer) clearTimeout(this.pingTimer);
        this.binaryMoveThrottler.cancel();
        this.stopPointerBroadcast();
        // Otherwise these fire after teardown and toast about a slide the user
        // has already navigated away from.
        for (const pending of this.pendingLayerCreates.values()) clearTimeout(pending.timer);
        this.pendingLayerCreates.clear();
        this.saves.cancel();
        if (typeof window !== 'undefined')
            window.removeEventListener('beforeunload', this.warnPending);
        this.bus.destroy();
        this.messageCallbacks.clear();
        this.binaryCallbacks.clear();
        this.pointerCallbacks.clear();
        this.playbackCallbacks.clear();
        this.connectionStatusCallbacks.clear();
        this.bindOverrideCallbacks.clear();
    }

    /**
     * Returns a promise that resolves with the next hydrate message.
     * If a hydrate was already buffered (from joinScope), resolves immediately.
     * Call clearBufferedHydration() before joinScope to ensure a fresh wait.
     */
    public waitForHydrate(): Promise<Extract<GSMessage, { type: 'hydrate' }>> {
        if (this.bufferedHydration) {
            const data = this.bufferedHydration;
            this.bufferedHydration = null;
            return Promise.resolve(data);
        }
        return new Promise((resolve) => {
            this.hydrateResolver = resolve;
        });
    }

    /** Clear any buffered hydration so the next waitForHydrate waits for a fresh message. */
    public clearBufferedHydration() {
        this.bufferedHydration = null;
        this.hydrateResolver = null;
    }

    public getServerTime(): number {
        return this.clock.now();
    }

    private startClockSync() {
        if (this.pingTimer) clearTimeout(this.pingTimer);
        const sendPing = () => {
            const buffer = new ArrayBuffer(9);
            const view = new DataView(buffer);
            view.setUint8(0, 0x08);
            view.setFloat64(1, Date.now(), true);
            this.bus.sendRaw(buffer);
            this.pingTimer = setTimeout(sendPing, 3000);
        };
        sendPing();
    }

    private handlePong(data: Omit<Extract<GSMessage, { type: 'pong' }>, 'type'>) {
        this.clock.observe(data);
    }

    public subscribeToJson(cb: ServerMessageCallback) {
        this.messageCallbacks.add(cb);
        if (this.bufferedHydration) {
            cb(this.bufferedHydration);
            this.bufferedHydration = null;
        }
        return () => {
            this.messageCallbacks.delete(cb);
        };
    }

    public subscribeToBinary(cb: BinaryMessageCallback) {
        this.binaryCallbacks.add(cb);
        return () => {
            this.binaryCallbacks.delete(cb);
        };
    }

    /** Subscribe to co-editor pointer positions for the current slide. */
    public subscribeToPointer(cb: PointerCallback) {
        this.pointerCallbacks.add(cb);
        return () => {
            this.pointerCallbacks.delete(cb);
        };
    }

    public subscribeToPlayback(cb: PlaybackCallback) {
        this.playbackCallbacks.add(cb);
        return () => {
            this.playbackCallbacks.delete(cb);
        };
    }

    public getPlayback(id: number) {
        return this.playbackStates.get(id);
    }

    public setPlayback(id: number, pb: Extract<Layer, { type: 'video' }>['playback']) {
        this.playbackStates.set(id, pb);
    }

    /** Wall currently bound to this editor session (if any) */
    public boundWallId: string | null = null;
    private lastBindRequestId: string | null = null;

    /** Join a project/commit/slide scope. Re-sends hello if already connected. */
    public joinScope(projectId: string, commitId: string, slideId: string) {
        if (
            this.currentProjectId !== projectId ||
            this.currentCommitId !== commitId ||
            this.currentSlideId !== slideId
        ) {
            this.clearDrafts({ project: projectId, commit: commitId, slide: slideId });
            this.binaryMoveThrottler.cancel();
            for (const pending of this.pendingLayerCreates.values()) clearTimeout(pending.timer);
            this.pendingLayerCreates.clear();
            this.saves.cancel();
        }
        this.currentProjectId = projectId;
        this.currentCommitId = commitId;
        this.currentSlideId = slideId;
        // Playback cache is scope-local; avoid cross-scope numericId collisions.
        this.playbackStates.clear();

        if (this.bus.ready) {
            this.sendJSON({
                type: 'switch_scope',
                historyId: editorHistoryId(),
                projectId,
                commitId,
                slideId
            });
        }

        // Auto-rebind the wall to the new slide when navigating
        if (this.boundWallId && this.bus.ready) {
            const requestId = this.makeBindRequestId();
            this.lastBindRequestId = requestId;
            this.sendJSON({
                type: 'request_bind_wall',
                requestId,
                wallId: this.boundWallId,
                projectId,
                commitId,
                slideId
            });
        }
    }

    /** Bind a wall to follow this editor's current scope */
    public bindWall(wallId: string, projectId: string, commitId: string, slideId: string) {
        this.boundWallId = wallId;
        const requestId = this.makeBindRequestId();
        this.lastBindRequestId = requestId;
        this.sendJSON({
            type: 'request_bind_wall',
            requestId,
            wallId,
            projectId,
            commitId,
            slideId
        });
    }

    /** Unbind the currently bound wall */
    public unbindWall() {
        if (this.boundWallId) {
            this.sendJSON({
                type: 'unbind_wall',
                wallId: this.boundWallId
            });
            this.boundWallId = null;
        }
    }

    private clearDrafts(next?: { project: string; commit: string; slide: string }) {
        if (this.drafts.size)
            toast.warning(
                'Offline edits kept in this tab. Return to this slide when connected to send them.'
            );
        this.offline.switchTo(next);
        this.retired.clear();
        this.identities.clear();
        this.projected.clear();
    }
    /** Whether this editor is still in that project's scope, and on that commit when given. */
    public holds(projectId: string, commitId?: string) {
        return (
            this.currentProjectId === projectId &&
            (commitId === undefined || this.currentCommitId === commitId)
        );
    }

    public leaveScope() {
        this.clearDrafts();
        for (const pending of this.pendingLayerCreates.values()) clearTimeout(pending.timer);
        this.pendingLayerCreates.clear();
        this.saves.cancel();
        if (!this.currentProjectId) return;
        this.sendJSON({ type: 'leave_scope' });
        this.currentProjectId = null;
        this.currentCommitId = null;
        this.currentSlideId = null;
        this.playbackStates.clear();
    }

    /** Request the bus to save the current scope state */
    public requestSave(message: string) {
        if (
            this.drafts.size ||
            (this.currentCommitId && this.offline.pending(this.currentCommitId).length)
        ) {
            this.saveCallbacks.forEach((cb) =>
                cb({
                    type: 'stage_save_response',
                    success: false,
                    error: 'Reconnect and revisit slides with offline edits before saving.'
                })
            );
            return;
        }
        this.saves.start(
            (requestId) => this.sendJSON({ type: 'stage_save', message, requestId }),
            (error) =>
                this.saveCallbacks.forEach((cb) =>
                    cb({ type: 'stage_save_response', success: false, error })
                )
        );
    }

    /** Notify the bus that the scope is dirty */
    public sendDirty() {
        this.saves.cancel();
        this.sendJSON({ type: 'stage_dirty' });
    }

    // Trailing edge matters: without it, the position you stop on is never sent
    // and peers keep pointing at wherever the last tick happened to land.
    private sendPointerThrottled = throttle(
        (x: number, y: number) => {
            this.sendJSON({ type: 'pointer', x, y });
        },
        { wait: POINTER_BROADCAST_INTERVAL_MS }
    );

    private lastPointer: { x: number; y: number } | null = null;
    private pointerHeartbeat: ReturnType<typeof setInterval> | null = null;

    /** Broadcast the local stage pointer to co-editors on the same slide. */
    public sendPointer(x: number, y: number) {
        if (!this.currentSlideId) return;
        this.lastPointer = { x, y };
        this.sendPointerThrottled(x, y);

        if (this.pointerHeartbeat) return;
        this.pointerHeartbeat = setInterval(() => {
            if (!this.lastPointer || !this.currentSlideId) return;
            this.sendPointerThrottled(this.lastPointer.x, this.lastPointer.y);
        }, POINTER_HEARTBEAT_INTERVAL_MS);
    }

    /**
     * Stop advertising a pointer position, e.g. once it leaves the stage.
     * Peers then simply age the cursor out; no departure message is needed.
     */
    public stopPointerBroadcast() {
        if (this.pointerHeartbeat) {
            clearInterval(this.pointerHeartbeat);
            this.pointerHeartbeat = null;
        }
        this.lastPointer = null;
    }

    public subscribeToSaveResponse(cb: SaveResponseCallback) {
        this.saveCallbacks.add(cb);
        return () => {
            this.saveCallbacks.delete(cb);
        };
    }

    /** Subscribe to connection status changes (connecting, connected, reconnecting, disconnected) */
    public onConnectionStatusChange(cb: ConnectionStatusCallback) {
        this.connectionStatusCallbacks.add(cb);
        return () => {
            this.connectionStatusCallbacks.delete(cb);
        };
    }

    public onBindOverride(cb: BindOverrideCallback) {
        this.bindOverrideCallbacks.add(cb);
        return () => {
            this.bindOverrideCallbacks.delete(cb);
        };
    }

    /** *Cancel* while asking the room: the server withdraws the request (decision 93). */
    public withdrawBindRequest(requestId: string, wallId: string) {
        this.sendJSON({ type: 'withdraw_bind_request', requestId, wallId });
    }

    public getLastBindRequestId() {
        return this.lastBindRequestId;
    }

    /** Current connection status */
    public get connectionStatus(): ConnectionStatus {
        return this.bus.status;
    }

    private makeBindRequestId(): string {
        const rand = Math.random().toString(36).slice(2, 10);
        return `bind_${Date.now()}_${rand}`;
    }

    /**
     * Send an upsert for a newly created layer and wait for the server to
     * confirm it reached the commit. Use this instead of sendJSON whenever a
     * layer is created, so a failed write cannot pass silently.
     */
    public createLayer = (origin: string, layer: Layer, gesture?: string): void => {
        if ((layer as LayerWithEditorState).isUploading) return;
        const createRequestId = crypto.randomUUID();
        this.identities.set(layer.numericId, createRequestId);
        this.trackLayerCreate(createRequestId, layer.numericId);

        const message = {
            type: 'upsert_layer',
            origin,
            layer,
            gesture,
            createRequestId
        } as GSMessage;

        if (this.sendJSON(message)) return;

        // Socket not ready: wait for a reconnect rather than dropping the
        // message and letting the acknowledgement time out.
        void this.bus.waitUntilReady().then((ready) => {
            if (!this.pendingLayerCreates.has(createRequestId)) return;
            if (ready && this.sendJSON(message)) return;
            this.failLayerCreate(
                createRequestId,
                `Layer ${layer.numericId} could not be sent. Reloading the slide to avoid losing work.`
            );
        });
    };

    public transformHistory(direction: 'undo' | 'redo', target: 'slides' | 'canvas' = 'canvas') {
        const {
            currentProjectId: projectId,
            currentCommitId: commitId,
            currentSlideId: slideId
        } = this;
        if (
            !projectId ||
            !commitId ||
            !slideId ||
            !this.sendJSON({
                type: 'transform_history',
                direction,
                target,
                projectId,
                commitId,
                slideId
            })
        )
            toast.error('Reconnect to edit this slide.');
    }

    /** Returns whether the message reached the socket. */
    public sendJSON = (data: GSMessage): boolean => {
        // Upload drafts exist only in this editor. Cover every caller (parameter
        // edits, drag/pinch, reordering, and delayed throttled updates) centrally.
        if (
            data.type === 'upsert_layer' &&
            ((data.layer as LayerWithEditorState).isUploading ||
                this.isLocalUpload(data.layer.numericId))
        )
            return false;
        if (data.type === 'delete_layer' && this.isLocalUpload(data.numericId)) return false;
        if (data.type === 'seed_scope')
            data = {
                ...data,
                layers: data.layers.filter((layer) => !(layer as LayerWithEditorState).isUploading)
            };
        if (data.type === 'clear_stage' || data.type === 'delete_layer') {
            if (data.type === 'clear_stage') this.drafts.clear();
            else this.drafts.delete(data.numericId);
            // A disconnected create waiting for reconnect must not resurrect a
            // layer that the user deleted (or cleared) in the meantime.
            for (const [id, pending] of this.pendingLayerCreates) {
                if (data.type === 'clear_stage' || pending.numericId === data.numericId) {
                    clearTimeout(pending.timer);
                    this.pendingLayerCreates.delete(id);
                }
            }
        }
        // Diff against committed JSON, never transient binary motion or the mutable canvas nodes.
        if (data.type === 'upsert_layer') {
            if (!data.createRequestId)
                data = { ...data, entityId: this.identities.get(data.layer.numericId) };
            const before = this.projected.get(data.layer.numericId);
            if (before && !data.createRequestId && before.type === data.layer.type)
                data = { ...data, fields: changedFields(before, data.layer) };
        }
        if (data.type === 'delete_layer')
            data = { ...data, entityId: this.identities.get(data.numericId) };
        const accepted = (sent: boolean) => {
            if (!sent && data.type === 'upsert_layer' && data.fields && !data.createRequestId) {
                const id = data.layer.numericId;
                const base = this.projected.get(id);
                if (base && (this.drafts.has(id) || this.offline.size < 100))
                    this.drafts.set(id, {
                        base,
                        entityId: this.identities.get(id),
                        local: structuredClone(data.layer)
                    });
                else toast.error('Offline edit could not be queued.');
            }
            if (sent) {
                if (data.type === 'upsert_layer') {
                    this.drafts.delete(data.layer.numericId);
                    this.projected.set(data.layer.numericId, structuredClone(data.layer));
                }
                if (data.type === 'delete_layer') {
                    this.retired.add(data.numericId);
                    this.projected.delete(data.numericId);
                }
                if (data.type === 'clear_stage') this.projected.clear();
            }
            return sent;
        };
        // Protocol discipline:
        // Editor upsert_layer for video should never carry playback timeline fields.
        if (data.type === 'upsert_layer' && data.layer.type === 'video') {
            const { playback: _playback, ...layerWithoutPlayback } = data.layer;
            return accepted(
                this.bus.sendRaw(JSON.stringify({ ...data, layer: layerWithoutPlayback }))
            );
        }
        return accepted(this.bus.sendJSON(data));
    };

    private binaryMoveThrottler = new Throttler(
        (
            numericId: number,
            x: number,
            y: number,
            width: number,
            height: number,
            scaleX: number,
            scaleY: number,
            rotation: number
        ) => {
            if (
                this.isLocalUpload(numericId) ||
                this.pendingLayerCreates.has(this.identities.get(numericId) ?? '')
            )
                return;
            const buffer = new ArrayBuffer(33);
            const view = new DataView(buffer);
            view.setUint8(0, 0x05);
            view.setUint16(1, 1, true);
            view.setUint16(3, numericId, true);
            view.setFloat32(5, x, true);
            view.setFloat32(9, y, true);
            view.setFloat32(13, width, true);
            view.setFloat32(17, height, true);
            view.setFloat32(21, scaleX, true);
            view.setFloat32(25, scaleY, true);
            view.setFloat32(29, rotation, true);
            this.bus.sendRaw(buffer);
        },
        { wait: 16 }
    );

    private isLocalUpload(numericId: number): boolean {
        return Boolean(window.__EDITOR_STORE__?.getState().layers.get(numericId)?.isUploading);
    }

    public broadcastBinaryMove = (
        ...args: Parameters<typeof this.binaryMoveThrottler.maybeExecute>
    ) => {
        if (!this.isLocalUpload(args[0])) this.binaryMoveThrottler.maybeExecute(...args);
    };
    public flushBinaryMove = () => this.binaryMoveThrottler.flush();
    public cancelBinaryMove = () => this.binaryMoveThrottler.cancel();
}

// --- VITE HMR DEFENSE STRATEGY ---
if (import.meta.hot) {
    import.meta.hot.dispose(() => {
        if (typeof window !== 'undefined' && window.__EDITOR_ENGINE__) {
            window.__EDITOR_ENGINE__.destroy();
            window.__EDITOR_ENGINE__ = undefined;
        }
    });
}
