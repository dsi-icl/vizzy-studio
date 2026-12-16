'use client';

import { BusClient } from './busClient';
import type { Pose } from './layerWindow';
import { PlaybackClock, syncVideo, presentationTime, DecodedFrameGuard } from './playbackTiming';
import { SpatialShadow } from './spatialShadow';
import { getCullingPadding } from './stageGeometry';
import { probeLease } from './timingProbe';
import {
    GSMessageSchema,
    type GSMessage,
    type LayerWithWallComponentState,
    type LayerWithWallEngineState
} from './types';
import {
    WALL_MOVE,
    MOVE_DURATION as LAYER_ANIMATION_DURATION,
    MotionQueue,
    readPose
} from './wallMotion';

const activePlayback = new WeakMap<object, symbol>();

export interface Viewport {
    x: number;
    y: number;
    w: number;
    h: number;
}

type LayoutUpdateCallback = (data: GSMessage) => void;

const synchronizedPlayback = new WeakSet<object>();
const registered = new WeakMap<HTMLElement, LayerWithWallComponentState>();
export class WallEngine {
    private bus: BusClient;
    private pingTimer: ReturnType<typeof setTimeout> | null = null;
    private reconnectClearTimer: ReturnType<typeof setTimeout> | null = null;
    private playbackStartRafs = new Map<number, number>();
    private playbackDriftRafs = new Map<number, number>();

    // Clock Sync State
    private experiment?: SpatialShadow;
    get spatialShadow() {
        return this.experiment && this.showDiagnostics() ? this.experiment : undefined;
    }
    private diagnosticLaunch?: string;
    private diagnosticUntil = 0;
    public showDiagnostics() {
        return performance.now() < this.diagnosticUntil;
    }
    private clock = new PlaybackClock();

    // Render State
    public layers = new Map<number, LayerWithWallEngineState>();

    private active = new Set<number>();
    public clearLayers() {
        this.layers.clear();
        this.active.clear();
        this.pendingMoves.clear();
        this.experiment?.reset();
    }
    public removeLayer(id: number) {
        this.layers.delete(id);
        this.active.delete(id);
        this.experiment?.reset(id);
    }
    public invalidateViewport() {
        for (const id of this.layers.keys()) this.active.add(id);
    }
    // The DOM retains the last transform. A settled layer costs no geometry or style work.
    public renderLayers(
        now: number,
        render: (layer: LayerWithWallEngineState) => boolean | undefined
    ) {
        this.pendingMoves.drain(now, this.applyMoves);
        for (const id of this.active) {
            const layer = this.layers.get(id);
            if (!layer) {
                this.active.delete(id);
                continue;
            }
            const resample = render(layer);
            if (
                !resample &&
                layer.type !== 'map' &&
                !layer.config.motion &&
                (!layer.animStartTime || now >= layer.animStartTime + layer.animDuration)
            )
                this.active.delete(id);
        }
    }
    private layoutCallbacks = new Set<LayoutUpdateCallback>();
    public viewport: Viewport;
    public wallId: string;
    public customRenderUrl: string | undefined;
    public boundSource: 'live' | 'gallery' | 'signage' | undefined;

    private constructor(wallId: string, viewport: Viewport) {
        this.wallId = wallId;
        this.viewport = viewport;

        this.bus = new BusClient({
            auth: {
                kind: 'wall',
                wallId: this.wallId,
                col: Math.round(viewport.x / Math.max(1, viewport.w)),
                row: Math.round(viewport.y / Math.max(1, viewport.h))
            },
            onOpen: () => {
                console.log('Wall Engine: Connected to Master Server');
                this.clock.reconnect();
                this.experiment = undefined;
                this.diagnosticUntil = 0;
                if (this.pingTimer) clearTimeout(this.pingTimer);
            },
            onMessage: (event) => this.handleMessage(event)
        });

        this.bus.onReady(() => this.startClockSync());

        // On reconnecting: avoid immediate full clear/hydrate churn during short network blips.
        // Only clear if disconnect is sustained.
        this.bus.onSocketStateChange((status) => {
            if (status === 'reconnecting') {
                if (this.reconnectClearTimer) clearTimeout(this.reconnectClearTimer);
                this.reconnectClearTimer = setTimeout(() => {
                    if (this.bus.status === 'connected') return;
                    this.clearLayers();
                    this.layoutCallbacks.forEach((cb) => cb({ type: 'hydrate', layers: [] }));
                }, 8_000);
            } else if (status === 'connected') {
                if (this.reconnectClearTimer) {
                    clearTimeout(this.reconnectClearTimer);
                    this.reconnectClearTimer = null;
                }
            }
        });
    }

    /** Access the underlying WebSocket (changes on each reconnect) */
    public get ws(): WebSocket {
        return this.bus.ws;
    }

    public destroy() {
        console.log('Wall Engine: Assassinating ghost instance...');
        if (this.pingTimer) clearTimeout(this.pingTimer);
        if (this.reconnectClearTimer) clearTimeout(this.reconnectClearTimer);
        for (const rafId of this.playbackStartRafs.values()) cancelAnimationFrame(rafId);
        this.playbackStartRafs.clear();
        for (const rafId of this.playbackDriftRafs.values()) cancelAnimationFrame(rafId);
        this.playbackDriftRafs.clear();
        this.clearLayers();
        this.bus.destroy();
        this.layoutCallbacks.clear();
    }

    // --- SINGLETON ACCESSOR ---
    public static getInstance(wallId: string, viewport?: Viewport): WallEngine {
        if (typeof window === 'undefined') {
            throw new Error('WallEngine can only be used in the browser');
        }
        // Escape Vite's module scope by anchoring the Singleton to the Window
        if (window.__WALL_ENGINE__ && window.__WALL_ENGINE__.wallId !== wallId) {
            // Client-side routing can change the wall target or slug. The cached
            // engine still holds a BusClient connected to the previous wallId, so
            // tearing it down is safer
            window.__WALL_ENGINE__.destroy();
            window.__WALL_ENGINE__ = undefined;
        }
        if (!window.__WALL_ENGINE__) {
            if (!viewport) throw new Error('Viewport must be provided on first initialization');
            window.__WALL_ENGINE__ = new WallEngine(wallId, viewport);
        } else if (viewport) {
            window.__WALL_ENGINE__.experiment = undefined;
            window.__WALL_ENGINE__.viewport = viewport;
        }
        return window.__WALL_ENGINE__;
    }

    // --- REACT INTERFACE ---
    public subscribeToLayoutUpdates(callback: LayoutUpdateCallback) {
        this.layoutCallbacks.add(callback);
        return () => this.layoutCallbacks.delete(callback);
    }

    public onReady(callback: () => void) {
        return this.bus.onReady(callback);
    }

    public registerLayer(layer: LayerWithWallComponentState, el: HTMLElement) {
        let layerPtr = this.layers.get(layer.numericId);
        // An unrelated React render must not rewind an in-flight drag to its last persisted pose.
        const sameLayer = layerPtr?.el === el && registered.get(el) === layer;
        registered.set(el, layer);
        if (!sameLayer) {
            this.experiment?.reset(layer.numericId);
            this.active.add(layer.numericId);
        }
        if (!layerPtr) {
            layerPtr = {
                ...layer,
                el,
                animDuration: LAYER_ANIMATION_DURATION,
                animStartTime: 0,
                startPos: { ...layer.config },
                targetPos: { ...layer.config }
            };
            this.layers.set(layer.numericId, layerPtr);
        } else if (!sameLayer) {
            // Hydrate can reuse numericIds across slides. Always refresh the cached layer
            // payload so stale visibility/position from a previous slide cannot leak.
            const preservedVideoPlayback =
                layerPtr.type === 'video' && layer.type === 'video' && layerPtr.url === layer.url
                    ? (layerPtr.playback ?? layer.playback)
                    : null;

            if (!preservedVideoPlayback) synchronizedPlayback.delete(layerPtr);
            Object.assign(layerPtr, layer);
            layerPtr.startPos = { ...layer.config };
            layerPtr.targetPos = { ...layer.config };
            layerPtr.animStartTime = 0;
            layerPtr.animDuration = LAYER_ANIMATION_DURATION;

            if (layer.type === 'video' && preservedVideoPlayback && layerPtr.type === 'video') {
                layerPtr.playback = preservedVideoPlayback;
            }
        }
        layerPtr.el = el; // Update ref if React re-rendered
        if (layerPtr.type !== 'video' || layer.type !== 'video') return;
        // VIDEO_SYNC can advance independently of the React layer snapshot.
        // An explicit newer start anchor still wins, including on the same DOM node.
        if (
            !synchronizedPlayback.has(layerPtr) &&
            layer.playback &&
            (!layerPtr.playback ||
                layer.playback.anchorServerTime > layerPtr.playback.anchorServerTime)
        )
            layerPtr.playback = layer.playback;

        // Evaluate the timeline and start playing/seeking immediately
        this.handlePlaybackStateChange(layerPtr);
    }

    // --- CLOCK SYNC ---
    public getServerTime(): number {
        return this.clock.now();
    }

    public frameTime(frame: number) {
        return presentationTime(this.getServerTime(), frame);
    }

    private startClockSync() {
        if (this.pingTimer) clearTimeout(this.pingTimer);
        let burst = 3;
        const sendPing = () => {
            const buffer = new ArrayBuffer(10);
            const view = new DataView(buffer);
            view.setUint8(0, 0x08);
            view.setUint8(9, WALL_MOVE);
            view.setFloat64(1, Date.now(), true);
            this.bus.sendRaw(buffer);
            this.pingTimer = setTimeout(sendPing, burst-- > 0 ? 250 : 2000);
        };
        sendPing();
    }

    private handlePong(data: Omit<Extract<GSMessage, { type: 'pong' }>, 'type'>) {
        this.clock.observe(data);
    }

    private pendingMoves = new MotionQueue();
    private applyMoves = (view: DataView, at: number, owners?: (Pose | undefined)[]) => {
        // Opcode: Batched Move
        if (view.byteLength < 3) return;
        const count = view.getUint16(1, true);
        if (!owners && view.byteLength !== 3 + 30 * count) return;
        const shadow = this.spatialShadow;
        shadow?.begin(count, !!owners);
        let offset = 3;
        for (let i = 0; i < count; i++) {
            const id = view.getUint16(offset, true);
            const layer = this.layers.get(id);

            if (layer && (!owners || (owners[i] === layer.config && at > layer.animStartTime))) {
                layer.startPos = owners
                    ? readPose(view, 11 + 30 * count + 28 * i)
                    : this.calculateCurrentPosition(layer, at);
                layer.targetPos = readPose(view, offset + 2);
                this.active.add(id);
                layer.animStartTime = at;
                layer.animDuration = LAYER_ANIMATION_DURATION;
                if (shadow) {
                    if (
                        !layer.config.visible ||
                        layer.config.motion ||
                        !(
                            layer.type === 'image' ||
                            layer.type === 'shape' ||
                            layer.type === 'text' ||
                            (layer.type === 'web' && layer.url.startsWith('vizzy:'))
                        )
                    )
                        shadow.keep(id);
                    else
                        shadow.move(
                            id,
                            layer.startPos,
                            layer.targetPos,
                            layer.animStartTime,
                            getCullingPadding(layer, {
                                scaleX: Math.max(
                                    Math.abs(layer.startPos.scaleX),
                                    Math.abs(layer.targetPos.scaleX)
                                ),
                                scaleY: Math.max(
                                    Math.abs(layer.startPos.scaleY),
                                    Math.abs(layer.targetPos.scaleY)
                                )
                            })
                        );
                }
            } else shadow?.keep(id);
            offset += 30;
        }
        shadow?.end();
    };
    // --- MESSAGE ROUTING ---
    private handleMessage(event: MessageEvent) {
        // A. BINARY FAST-PATH (High-Frequency Movement)
        if (event.data instanceof ArrayBuffer) {
            const view = new DataView(event.data);
            const opcode = view.getUint8(0);

            if (opcode === 0x09) {
                const t0 = view.getFloat64(1, true);
                const t1 = view.getFloat64(9, true);
                const t2 = view.getFloat64(17, true);
                this.handlePong({ t0, t1, t2 });
                const duration = probeLease(view, this.diagnosticLaunch, this.getServerTime());
                if (!duration) this.experiment = undefined;
                else if (!this.spatialShadow) this.experiment = new SpatialShadow(this.viewport);
                this.diagnosticUntil = performance.now() + duration;
                return;
            }

            // VIDEO_SYNC binary: batched playback state from VSYNC loop
            if (opcode === 0x15) {
                const count = view.getUint16(1, true);
                let offset = 3;
                for (let i = 0; i < count; i++) {
                    const numericId = view.getUint16(offset, true);
                    const status =
                        view.getUint8(offset + 2) === 1
                            ? ('playing' as const)
                            : ('paused' as const);
                    const anchorMediaTime = view.getFloat64(offset + 3, true);
                    const anchorServerTime = view.getFloat64(offset + 11, true);

                    const layer = this.layers.get(numericId);
                    if (layer?.type === 'video') {
                        synchronizedPlayback.add(layer);
                        layer.playback = { status, anchorMediaTime, anchorServerTime };
                        this.handlePlaybackStateChange(layer);
                    }
                    offset += 19;
                }
                return;
            }

            if (opcode === WALL_MOVE) this.pendingMoves.enqueue(view, this.layers);
            if (opcode === 5) this.applyMoves(view, this.getServerTime());
            return;
        }

        // B. JSON SLOW-PATH (Low-Frequency Events)
        if (typeof event.data === 'string') {
            const data = GSMessageSchema.parse(JSON.parse(event.data));

            if (data.type === 'delete_layer') this.experiment?.reset(data.numericId);
            if (data.type === 'hydrate') {
                if (this.diagnosticLaunch !== data.navigation?.launchId) {
                    this.diagnosticUntil = 0;
                    this.experiment = undefined;
                } else this.experiment?.reset();
                this.diagnosticLaunch = data.navigation?.launchId;
                this.customRenderUrl = data.customRender?.url;
                this.boundSource = data.boundSource;
            }

            if (
                data.type === 'hydrate' ||
                data.type === 'upsert_layer' ||
                data.type === 'delete_layer' ||
                data.type === 'reboot' ||
                data.type === 'device_enrollment'
            ) {
                this.layoutCallbacks.forEach((cb) => cb(data));
            } else if (data.type === 'video_sync' || data.type === 'video_seek') {
                const layer = this.layers.get(data.numericId);
                if (layer?.type === 'video') {
                    synchronizedPlayback.add(layer);
                    layer.playback = data.playback ??
                        layer.playback ?? {
                            status: 'paused',
                            anchorMediaTime: data.type === 'video_seek' ? data.mediaTime : 0,
                            anchorServerTime: 0
                        };
                    this.handlePlaybackStateChange(layer);
                }
            }
        }
    }

    // --- PLAYBACK & SYNC LOGIC ---
    private handlePlaybackStateChange(layer: Extract<LayerWithWallEngineState, { type: 'video' }>) {
        const video = layer.el as HTMLVideoElement;
        if (!video || typeof video.play !== 'function') return;
        const layerId = layer.numericId;
        if (this.layers.get(layerId) !== layer) return;
        const token = Symbol();
        activePlayback.set(layer, token);
        const current = () =>
            activePlayback.get(layer) === token &&
            layer.el === video &&
            this.layers.get(layerId) === layer;
        layer.rvfcActive = false;
        const pendingStartRaf = this.playbackStartRafs.get(layerId);
        if (pendingStartRaf !== undefined) {
            cancelAnimationFrame(pendingStartRaf);
            this.playbackStartRafs.delete(layerId);
        }
        const pendingDriftRaf = this.playbackDriftRafs.get(layerId);
        if (pendingDriftRaf !== undefined) {
            cancelAnimationFrame(pendingDriftRaf);
            this.playbackDriftRafs.delete(layerId);
        }

        // CRITICAL HYDRATION FIX:
        // Wait for the video to parse its headers before attempting to seek
        if (video.readyState === 0) {
            video.addEventListener(
                'loadedmetadata',
                () => {
                    if (current()) this.handlePlaybackStateChange(layer);
                },
                { once: true }
            );
            return;
        }
        if (video.readyState < 2) {
            // 2 = HAVE_CURRENT_DATA
            video.addEventListener(
                'loadeddata',
                () => {
                    if (current()) this.handlePlaybackStateChange(layer);
                },
                { once: true }
            );
            return;
        }

        if (layer.playback.status === 'paused') {
            video.pause();
            video.playbackRate = 1.0;
            if (Math.abs(video.currentTime - layer.playback.anchorMediaTime) > 0.05) {
                video.currentTime = layer.playback.anchorMediaTime;
            }
            layer.rvfcActive = false;
        } else if (layer.playback.status === 'playing') {
            // Seek during the coordinated lead-in so play() doesn't start on an old frame.
            if (this.getServerTime() < layer.playback.anchorServerTime) {
                video.pause();
                video.playbackRate = 1;
                if (Math.abs(video.currentTime - layer.playback.anchorMediaTime) > 0.001)
                    video.currentTime = layer.playback.anchorMediaTime;
            }
            const checkTime = () => {
                if (!current()) return;
                const now = this.getServerTime();

                if (now >= layer.playback.anchorServerTime) {
                    const { ended } = syncVideo(
                        video,
                        layer.playback,
                        now,
                        layer.duration,
                        layer.loop ?? true
                    );
                    if (ended) {
                        this.playbackStartRafs.delete(layerId);
                        return;
                    }
                    video.play().catch((e) => console.error('Autoplay blocked:', e));

                    // Attach Drift Controller safely
                    if ('requestVideoFrameCallback' in video) {
                        layer.rvfcActive = true;
                        const guard = new DecodedFrameGuard();
                        const checkFrame: VideoFrameRequestCallback = (_, frame) => {
                            if (!current() || layer.playback.status !== 'playing') return;
                            if (
                                !guard.observe(
                                    video,
                                    layer.playback,
                                    this.getServerTime(),
                                    layer.loop ?? true,
                                    frame
                                )
                            )
                                this.driftController(layer);
                            if (layer.playback.status === 'playing' && current())
                                video.requestVideoFrameCallback(checkFrame);
                        };
                        video.requestVideoFrameCallback(checkFrame);
                    } else {
                        // Fallback for browsers without RVFC: run drift correction at frame rate.
                        const driftLoop = () => {
                            if (!current()) return;
                            if (layer.playback.status !== 'playing' || !layer.el) {
                                this.playbackDriftRafs.delete(layerId);
                                return;
                            }
                            this.driftController(layer);
                            const rafId = requestAnimationFrame(driftLoop);
                            this.playbackDriftRafs.set(layerId, rafId);
                        };
                        const rafId = requestAnimationFrame(driftLoop);
                        this.playbackDriftRafs.set(layerId, rafId);
                    }
                    this.playbackStartRafs.delete(layerId);
                } else {
                    const rafId = requestAnimationFrame(checkTime);
                    this.playbackStartRafs.set(layerId, rafId);
                }
            };

            const rafId = requestAnimationFrame(checkTime);
            this.playbackStartRafs.set(layerId, rafId);
        }
    }

    private driftController(layer: Extract<LayerWithWallEngineState, { type: 'video' }>) {
        if (layer.playback.status !== 'playing' || !layer.el) {
            layer.rvfcActive = false;
            const pendingDriftRaf = this.playbackDriftRafs.get(layer.numericId);
            if (pendingDriftRaf !== undefined) {
                cancelAnimationFrame(pendingDriftRaf);
                this.playbackDriftRafs.delete(layer.numericId);
            }
            return;
        }

        const video = layer.el as HTMLVideoElement;
        const currentServerTime = this.getServerTime();

        syncVideo(video, layer.playback, currentServerTime, layer.duration, layer.loop ?? true);
    }

    // --- MATH & LERP ---
    private lerp(start: number, end: number, t: number): number {
        return start + (end - start) * t;
    }

    public calculateCurrentPosition(layer: LayerWithWallEngineState, now = this.getServerTime()) {
        if (!layer.animStartTime || layer.animDuration <= 0) return layer.targetPos;

        let t = (now - layer.animStartTime) / layer.animDuration;
        t = Math.max(0, Math.min(1, t));

        return {
            cx: this.lerp(layer.startPos.cx, layer.targetPos.cx, t),
            cy: this.lerp(layer.startPos.cy, layer.targetPos.cy, t),
            scaleX: this.lerp(layer.startPos.scaleX, layer.targetPos.scaleX, t),
            scaleY: this.lerp(layer.startPos.scaleY, layer.targetPos.scaleY, t),
            rotation: this.lerp(layer.startPos.rotation, layer.targetPos.rotation, t),
            width: this.lerp(layer.startPos.width, layer.targetPos.width, t),
            height: this.lerp(layer.startPos.height, layer.targetPos.height, t),
            zIndex: layer.config.zIndex
        };
    }

    public sendJSON = (data: GSMessage) => {
        this.bus.sendJSON(data);
    };
}

// --- VITE HMR DEFENSE STRATEGY ---
if (import.meta.hot) {
    import.meta.hot.dispose(() => {
        if (typeof window !== 'undefined' && window.__WALL_ENGINE__) {
            window.__WALL_ENGINE__.destroy();
            window.__WALL_ENGINE__ = undefined;
        }
    });
}
