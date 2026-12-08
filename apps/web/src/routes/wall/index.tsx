'use client';

import { TriangleDashedIcon } from '@phosphor-icons/react';
import { DEFAULT_STAGE_LAYOUT, type StageLayout } from '@repo/db/schema';
import { createFileRoute } from '@tanstack/react-router';
import QRCode from 'qrcode';
import { useEffect, useState, useMemo, useRef, type CSSProperties } from 'react';

import { MapWrapper, type WallMapRenderer } from '~/components/MapWrapper';
import { TiledImage } from '~/components/TiledImage';
import { WallBackgroundCanvas } from '~/components/WallBackgroundCanvas';
import { WallNetworkLayer, type NetworkWallRenderer } from '~/components/WallNetworkLayer';
import { useWallFonts } from '~/hooks/useWallFonts';
import { getOrCreateDeviceIdentity } from '~/lib/deviceIdentity';
import { resolveIframeSandbox } from '~/lib/iframeSandbox';
import { toCssFilterString } from '~/lib/layerFilters';
import { imagePreviewUrl } from '~/lib/mediaUtils';
import {
    getPolylineLength,
    getShapeEffectFrame,
    getShapeEffectSettings,
    getShapeOutline,
    partialShapeOutline
} from '~/lib/shapeEffects';
import { createSignedServerFnFetch, signedFetch } from '~/lib/signedFetch';
import { getLayerCullingRadii, getLineBounds } from '~/lib/stageGeometry';
import { TEXT_BASE_STYLE } from '~/lib/textRenderConfig';
import { getLinePaths, type LayerWithWallComponentState } from '~/lib/types';
import { WallEngine, type Viewport } from '~/lib/wallEngine';
import { $issueBoundServeLaunch } from '~/server/serve.fns';

const HYDRATE_FADE_MS = 1000;
const HYDRATE_IFRAME_TIMEOUT_MS = 2000;
const HYDRATE_VIDEO_READY_TIMEOUT_MS = 8_000;
const PRESENTATION_START_FALLBACK_MS = 12_000;
const WALL_MEDIA_COOKIE_REFRESH_MS = 60 * 60 * 1000;
const warmedImageUrls = new Set<string>();
type HydrateScopeContext = {
    projectId?: string;
    commitId?: string;
    slideId?: string;
};
type HydrateStagePayload = {
    layers: LayerWithWallComponentState[];
    presentationId?: string;
    customRenderUrl?: string;
    customRenderCompat: boolean;
    bindingId?: string;
    layout: StageLayout;
} & HydrateScopeContext;

export const Route = createFileRoute('/wall/')({
    head: () => ({
        meta: [{ title: 'Wall Display · Vizzy Studio' }]
    }),
    component: WallApp
});

type WallShapeLayer = Extract<LayerWithWallComponentState, { type: 'shape' }>;

function WallShapePath({ layer, overlay }: { layer: WallShapeLayer; overlay?: boolean }) {
    const dash = overlay ? [] : layer.strokeDash;
    const settings = getShapeEffectSettings(layer.effectSettings);
    const shared = {
        fill: overlay ? 'none' : layer.fill,
        stroke: overlay ? settings.accentColor : layer.strokeColor,
        strokeWidth: overlay ? Math.max(2, layer.strokeWidth * 0.65) : layer.strokeWidth,
        strokeDasharray: dash.join(' '),
        strokeDashoffset:
            !overlay && layer.shape === 'rectangle' ? (layer.strokeDash[0] ?? 0) / 2 : undefined,
        strokeLinecap: 'round' as const,
        strokeLinejoin: 'round' as const,
        overflow: 'visible' as const,
        'data-shape-outline': overlay ? undefined : ''
    };
    if (layer.shape === 'rectangle') {
        return (
            <rect
                {...shared}
                x={0}
                y={0}
                width={layer.config.width}
                height={layer.config.height}
                rx={layer.cornerRadius}
                ry={layer.cornerRadius}
            />
        );
    }
    return (
        <ellipse
            {...shared}
            cx={layer.config.width / 2}
            cy={layer.config.height / 2}
            rx={layer.config.width / 2}
            ry={layer.config.height / 2}
        />
    );
}

function WallApp() {
    const [layers, setLayers] = useState<LayerWithWallComponentState[]>([]);
    const [projectId, setProjectId] = useState<string>();
    const [customRenderUrl, setCustomRenderUrl] = useState<string | undefined>();
    const [customRenderCompat, setCustomRenderCompat] = useState(false);
    const [customRenderProjectId, setCustomRenderProjectId] = useState<string | undefined>();
    // A rebind of the same project rotates its Serve grant without changing the project ID.
    const [customRenderBindingId, setCustomRenderBindingId] = useState<string | undefined>();
    const [serveLaunch, setServeLaunch] = useState<{
        projectId: string;
        bindingId?: string;
        url: string;
        keepaliveUrl: string;
        traceId: string;
    } | null>(null);
    const [serveLaunchStatus, setServeLaunchStatus] = useState<
        'binding' | 'authorizing' | 'loading' | 'ready' | 'failed' | null
    >(null);
    const [serveLaunchErrorCode, setServeLaunchErrorCode] = useState<string | null>(null);
    const [serveGrantRetryCycle, setServeGrantRetryCycle] = useState(0);
    const [stageLayout, setStageLayout] = useState<StageLayout>({ ...DEFAULT_STAGE_LAYOUT });
    const { columns, rows, screenWidth, screenHeight } = stageLayout;
    const [physicalViewport, setPhysicalViewport] = useState({
        width: screenWidth,
        height: screenHeight
    });
    const [mapRenderers] = useState(() => new Map<number, WallMapRenderer>());
    const [networkRenderers] = useState(() => new Map<number, NetworkWallRenderer>());
    const physicalScale = Math.min(
        physicalViewport.width / Math.max(1, screenWidth),
        physicalViewport.height / Math.max(1, screenHeight)
    );
    const [blackOverlayOpacity, setBlackOverlayOpacity] = useState(1);
    const [iframeGateCycle, setIframeGateCycle] = useState(0);
    const [boundProjectId, setBoundProjectId] = useState<string | null>(null);
    const serveHydrateRef = useRef<{ bindingId: string; startedAt: number } | null>(null);
    const lastReportedServeFrameRef = useRef<string | null>(null);

    const transitionPhaseRef = useRef<'visible' | 'fadingOut' | 'waitingIframes' | 'fadingIn'>(
        'visible'
    );
    const queuedHydrateRef = useRef<HydrateStagePayload | null>(null);
    const fadeTimerRef = useRef<number | null>(null);
    const iframeGateRef = useRef<{
        cycle: number;
        expected: number;
        loadedKeys: Set<string>;
        timeoutId: number | null;
    } | null>(null);
    const presentationRef = useRef<{
        id: string;
        mediaReady: boolean;
        startAt: number | null;
        startTimer: number | null;
        fallbackTimer: number | null;
    } | null>(null);
    const stageHydrateRef = useRef<((next: HydrateStagePayload) => void) | null>(null);
    const maybeStartPresentationRef = useRef<() => void>(() => {});
    const lastHydrateContextRef = useRef<{ hasContent: boolean } & HydrateScopeContext>({
        hasContent: false
    });
    const [frameabilityByUrl, setFrameabilityByUrl] = useState<
        Record<string, { ok: boolean; reason?: string; fallback?: string }>
    >({});
    const [deviceEnrollmentId, setDeviceEnrollmentId] = useState<string | null>(null);
    const [enrollmentQrDataUrl, setEnrollmentQrDataUrl] = useState<string | null>(null);
    const isClient = typeof window !== 'undefined';
    const searchParams = useMemo(() => {
        if (!isClient) return null;
        return new URLSearchParams(window.location.search);
    }, [isClient]);
    const wallId = useMemo(() => searchParams?.get('w') ?? null, [searchParams]);
    useWallFonts(boundProjectId, wallId);
    const hasMissingParams = useMemo(() => {
        if (!searchParams) return true;
        return !searchParams.has('w') || !searchParams.has('c') || !searchParams.has('r');
    }, [searchParams]);
    const showVisualDebugger = useMemo(() => searchParams?.get('m') === 'dev', [searchParams]);
    const col = useMemo(() => Number.parseInt(searchParams?.get('c') || '0'), [searchParams]);
    const row = useMemo(() => Number.parseInt(searchParams?.get('r') || '0'), [searchParams]);

    useEffect(() => {
        const html = document.documentElement;
        const body = document.body;
        const prevHtmlCursor = html.style.cursor;
        const prevBodyCursor = body.style.cursor;
        html.style.cursor = 'none';
        body.style.cursor = 'none';
        return () => {
            html.style.cursor = prevHtmlCursor;
            body.style.cursor = prevBodyCursor;
        };
    }, []);

    useEffect(() => {
        const updatePhysicalViewport = () =>
            setPhysicalViewport({
                width: Math.max(1, window.innerWidth),
                height: Math.max(1, window.innerHeight)
            });
        updatePhysicalViewport();
        window.addEventListener('resize', updatePhysicalViewport);
        return () => window.removeEventListener('resize', updatePhysicalViewport);
    }, []);

    const myViewport = useMemo<Viewport>(() => {
        return {
            x: col * screenWidth,
            y: row * screenHeight,
            w: screenWidth,
            h: screenHeight
        };
    }, [col, row, screenHeight, screenWidth]);

    // Initialize Engine with this screen's specific physical location
    const engine = useMemo(
        () => (wallId ? WallEngine.getInstance(wallId, myViewport) : null),
        [wallId, myViewport]
    );

    const clearFadeTimer = () => {
        if (fadeTimerRef.current !== null) {
            window.clearTimeout(fadeTimerRef.current);
            fadeTimerRef.current = null;
        }
    };

    const clearIframeGate = () => {
        const gate = iframeGateRef.current;
        if (gate && gate.timeoutId !== null) {
            window.clearTimeout(gate.timeoutId);
        }
        iframeGateRef.current = null;
    };

    const clearPresentation = () => {
        const presentation = presentationRef.current;
        if (presentation?.startTimer !== null && presentation?.startTimer !== undefined)
            window.clearTimeout(presentation.startTimer);
        if (presentation?.fallbackTimer !== null && presentation?.fallbackTimer !== undefined)
            window.clearTimeout(presentation.fallbackTimer);
        presentationRef.current = null;
    };

    const countExpectedGatedResources = (
        nextLayers: LayerWithWallComponentState[],
        nextCustomRenderUrl?: string
    ) => {
        if (nextCustomRenderUrl) return 1;
        return nextLayers.filter(
            (layer) =>
                layer.config.visible &&
                (layer.type === 'web' || layer.type === 'image' || layer.type === 'video')
        ).length;
    };

    const hasHydrateContent = (next: HydrateStagePayload) =>
        !!next.customRenderUrl || next.layers.some((layer) => layer.config.visible);

    const shouldFadeHydrate = (next: HydrateStagePayload) => {
        const prev = lastHydrateContextRef.current;
        const nextHasContent = hasHydrateContent(next);

        if (prev.hasContent !== nextHasContent) return true;
        if (!prev.hasContent && !nextHasContent) return false;

        return (
            Boolean(next.presentationId) ||
            prev.projectId !== next.projectId ||
            prev.commitId !== next.commitId ||
            prev.slideId !== next.slideId
        );
    };

    const applyHydrateContent = (next: HydrateStagePayload) => {
        engine?.layers.clear();
        setLayers(next.layers);
        setProjectId(next.projectId);
        setBoundProjectId(next.projectId ?? null);
        if (!next.customRenderUrl) setServeLaunchStatus(null);
        else if (next.bindingId !== serveLaunch?.bindingId) setServeLaunchStatus('authorizing');
        setCustomRenderUrl(next.customRenderUrl);
        setCustomRenderCompat(next.customRenderCompat);
        setCustomRenderProjectId(next.customRenderUrl ? next.projectId : undefined);
        setCustomRenderBindingId(next.customRenderUrl ? next.bindingId : undefined);
        setStageLayout(next.layout);
        lastHydrateContextRef.current = {
            hasContent: hasHydrateContent(next),
            projectId: next.projectId,
            commitId: next.commitId,
            slideId: next.slideId
        };
    };

    const beginFadeIn = () => {
        clearFadeTimer();
        clearIframeGate();
        clearPresentation();
        transitionPhaseRef.current = 'fadingIn';
        setBlackOverlayOpacity(0);
        fadeTimerRef.current = window.setTimeout(() => {
            transitionPhaseRef.current = 'visible';
            const queued = queuedHydrateRef.current;
            if (!queued) return;
            queuedHydrateRef.current = null;
            stageHydrate(queued);
        }, HYDRATE_FADE_MS);
    };

    const maybeStartPresentation = () => {
        const presentation = presentationRef.current;
        if (!presentation?.mediaReady || presentation.startAt === null) return;
        if (presentation.startTimer !== null) window.clearTimeout(presentation.startTimer);
        const delay = Math.max(
            0,
            presentation.startAt - (engine?.getServerTime() ?? presentation.startAt)
        );
        presentation.startTimer = window.setTimeout(() => {
            if (presentationRef.current?.id === presentation.id) beginFadeIn();
        }, delay);
    };

    const finishResourceGate = () => {
        clearIframeGate();
        const presentation = presentationRef.current;
        if (!presentation) {
            beginFadeIn();
            return;
        }
        presentation.mediaReady = true;
        // A resource timeout still makes this screen ready to reveal with the
        // others. Waiting for a missing ready message would split the reveal.
        engine?.reportSlideReady(presentation.id);
        maybeStartPresentation();
    };

    const stageHydrate = (next: HydrateStagePayload) => {
        if (presentationRef.current && transitionPhaseRef.current !== 'visible') {
            // A newer slide supersedes an older prepare that may never receive a start.
            clearFadeTimer();
            clearIframeGate();
            clearPresentation();
            queuedHydrateRef.current = null;
            transitionPhaseRef.current = 'visible';
        }
        if (transitionPhaseRef.current !== 'visible') {
            queuedHydrateRef.current = next;
            return;
        }

        if (next.presentationId) {
            const id = next.presentationId;
            presentationRef.current = {
                id,
                mediaReady: false,
                startAt: null,
                startTimer: null,
                fallbackTimer: window.setTimeout(() => {
                    const presentation = presentationRef.current;
                    if (presentation?.id !== id || presentation.startAt !== null) return;
                    console.warn(`[Wall] Presentation ${id} timed out waiting for server start`);
                    presentation.startAt = engine?.getServerTime() ?? Date.now();
                    maybeStartPresentation();
                }, PRESENTATION_START_FALLBACK_MS)
            };
        }

        if (!shouldFadeHydrate(next)) {
            clearFadeTimer();
            clearIframeGate();
            transitionPhaseRef.current = 'visible';
            setBlackOverlayOpacity(0);
            applyHydrateContent(next);
            return;
        }

        transitionPhaseRef.current = 'fadingOut';
        setBlackOverlayOpacity(1);
        clearFadeTimer();
        fadeTimerRef.current = window.setTimeout(() => {
            applyHydrateContent(next);
            const expected = countExpectedGatedResources(next.layers, next.customRenderUrl);
            if (expected <= 0) {
                finishResourceGate();
                return;
            }
            const cycle = Date.now();
            setIframeGateCycle(cycle);
            transitionPhaseRef.current = 'waitingIframes';
            clearIframeGate();
            iframeGateRef.current = {
                cycle,
                expected,
                loadedKeys: new Set(),
                timeoutId: window.setTimeout(
                    () => {
                        finishResourceGate();
                    },
                    next.presentationId ? HYDRATE_VIDEO_READY_TIMEOUT_MS : HYDRATE_IFRAME_TIMEOUT_MS
                )
            };
        }, HYDRATE_FADE_MS);
    };
    const markIframeReady = (gateKey: string, cycle: number) => {
        const gate = iframeGateRef.current;
        if (!gate || gate.cycle !== cycle) return;
        gate.loadedKeys.add(gateKey);
        if (gate.loadedKeys.size >= gate.expected) {
            finishResourceGate();
        }
    };
    const markVideoReady = (video: HTMLVideoElement, numericId: number, cycle: number) => {
        if (video.readyState >= 2 && !video.seeking) {
            markIframeReady(`video:${numericId}`, cycle);
        }
    };

    useEffect(() => {
        stageHydrateRef.current = stageHydrate;
        maybeStartPresentationRef.current = maybeStartPresentation;
    });

    useEffect(() => {
        if (window.__WALL_RELOADING__) {
            setTimeout(() => {
                engine?.sendJSON({ type: 'rehydrate_please' });
            }, 500);
            window.__WALL_RELOADING__ = false;
        }
    }, [engine]);

    useEffect(() => {
        if (!engine || !wallId) return;
        let refreshTimer: number | null = null;
        let cancelled = false;

        const refreshMediaCookie = () => {
            if (cancelled) return;
            if (refreshTimer !== null) {
                window.clearTimeout(refreshTimer);
                refreshTimer = null;
            }
            signedFetch(
                '/api/wall/media-cookie',
                { method: 'POST' },
                { deviceKind: 'wall', wallId }
            )
                .then((res) => {
                    if (!res.ok) throw new Error(`Media cookie refresh failed: ${res.status}`);
                })
                .catch((error) => {
                    console.warn('[Wall] Failed to refresh media auth cookie', error);
                })
                .finally(() => {
                    if (!cancelled) {
                        refreshTimer = window.setTimeout(
                            refreshMediaCookie,
                            WALL_MEDIA_COOKIE_REFRESH_MS
                        );
                    }
                });
        };

        const unsubscribe = engine.onReady(refreshMediaCookie);
        return () => {
            cancelled = true;
            unsubscribe();
            if (refreshTimer !== null) window.clearTimeout(refreshTimer);
        };
    }, [engine, wallId]);

    useEffect(() => {
        if (!wallId || !customRenderProjectId) return;
        let cancelled = false;
        let retryTimer: number | null = null;
        let retryDelayMs = 1_000;
        let activeController: AbortController | null = null;
        const requestLaunch = () => {
            const controller = new AbortController();
            activeController = controller;
            let timedOut = false;
            const timeoutId = window.setTimeout(() => {
                timedOut = true;
                controller.abort();
            }, 15_000);
            const signedServerFnFetch = createSignedServerFnFetch({ deviceKind: 'wall', wallId });
            const timedFetch = ((input: RequestInfo | URL, init?: RequestInit) =>
                signedServerFnFetch(input, {
                    ...init,
                    signal: init?.signal
                        ? AbortSignal.any([init.signal, controller.signal])
                        : controller.signal
                })) as typeof fetch;
            void $issueBoundServeLaunch({
                data: { projectId: customRenderProjectId, wallId, entry: 'screen' },
                fetch: timedFetch
            })
                .then(({ url, keepaliveUrl, traceId }) => {
                    if (!cancelled) {
                        setServeLaunch({
                            projectId: customRenderProjectId,
                            bindingId: customRenderBindingId,
                            url,
                            keepaliveUrl,
                            traceId
                        });
                        setServeLaunchStatus('loading');
                        setServeLaunchErrorCode(null);
                    }
                })
                .catch((error) => {
                    if (cancelled) return;
                    console.warn('[Wall] Failed to obtain demo launch', error);
                    setServeLaunchStatus('failed');
                    setServeLaunchErrorCode(
                        timedOut ? 'authorization-timeout' : 'authorization-failed'
                    );
                    retryTimer = window.setTimeout(
                        requestLaunch,
                        retryDelayMs + Math.floor(Math.random() * 500)
                    );
                    retryDelayMs = Math.min(retryDelayMs * 2, 30_000);
                })
                .finally(() => {
                    window.clearTimeout(timeoutId);
                    if (activeController === controller) activeController = null;
                });
        };
        requestLaunch();
        return () => {
            cancelled = true;
            activeController?.abort();
            if (retryTimer !== null) window.clearTimeout(retryTimer);
        };
    }, [wallId, customRenderProjectId, customRenderBindingId, serveGrantRetryCycle]);

    useEffect(() => {
        if (
            !serveLaunch ||
            serveLaunch.projectId !== customRenderProjectId ||
            serveLaunch.bindingId !== customRenderBindingId
        )
            return;
        let cancelled = false;
        const keepalive = () => {
            const image = new Image();
            image.onerror = () => {
                if (!cancelled) setServeGrantRetryCycle((cycle) => cycle + 1);
            };
            const url = new URL(serveLaunch.keepaliveUrl);
            url.searchParams.set('t', String(Date.now()));
            image.src = url.toString();
        };
        const timer = window.setInterval(keepalive, 60_000);
        return () => {
            cancelled = true;
            window.clearInterval(timer);
        };
    }, [serveLaunch, customRenderProjectId, customRenderBindingId]);

    useEffect(() => {
        const unsubscribe = engine?.subscribeToLayoutUpdates((data) => {
            if (data.type === 'hydrate') {
                // Eagerly warm the browser cache for image URLs before React mounts them
                for (const layer of data.layers) {
                    if (layer.type === 'image') {
                        const url = layer.deepZoom ? imagePreviewUrl(layer.deepZoom) : layer.url;
                        if (url && !warmedImageUrls.has(url)) {
                            warmedImageUrls.add(url);
                            const img = new Image();
                            img.src = url;
                        }
                    }
                }
                if (
                    data.customRender?.url &&
                    data.bindingId &&
                    serveHydrateRef.current?.bindingId !== data.bindingId
                ) {
                    serveHydrateRef.current = {
                        bindingId: data.bindingId,
                        startedAt: performance.now()
                    };
                    setServeLaunchStatus('binding');
                    setServeLaunchErrorCode(null);
                }
                stageHydrateRef.current?.({
                    layers: data.layers,
                    customRenderUrl: data.customRender?.url,
                    customRenderCompat: Boolean(data.customRender?.compat),
                    bindingId: data.bindingId,
                    layout: data.layout ?? { ...DEFAULT_STAGE_LAYOUT },
                    projectId: data.projectId,
                    commitId: data.commitId,
                    slideId: data.slideId,
                    presentationId: data.presentationId
                });
            } else if (data.type === 'wall_slide_start') {
                const presentation = presentationRef.current;
                if (presentation?.id !== data.presentationId) return;
                presentation.startAt = data.startAt;
                maybeStartPresentationRef.current();
            } else if (data.type === 'upsert_layer') {
                if (data.layer.type === 'image') {
                    const url = data.layer.deepZoom
                        ? imagePreviewUrl(data.layer.deepZoom)
                        : data.layer.url;
                    if (url && !warmedImageUrls.has(url)) {
                        warmedImageUrls.add(url);
                        const img = new Image();
                        img.src = url;
                    }
                }
                setLayers((prev) => {
                    const existing = prev.find((l) => l.numericId === data.layer.numericId);
                    const nextLayer =
                        existing?.type === 'video' && data.layer.type === 'video'
                            ? { ...data.layer, playback: existing.playback ?? data.layer.playback }
                            : data.layer;
                    return [...prev.filter((l) => l.numericId !== data.layer.numericId), nextLayer];
                });
            } else if (data.type === 'network_influence') {
                setLayers((prev) =>
                    prev.map((layer) =>
                        layer.numericId === data.numericId &&
                        layer.type === 'graph' &&
                        layer.network
                            ? {
                                  ...layer,
                                  network: { ...layer.network, influence: data.influence }
                              }
                            : layer
                    )
                );
            } else if (data.type === 'delete_layer') {
                setLayers((prev) => prev.filter((l) => l.numericId !== data.numericId));
            } else if (data.type === 'device_enrollment') {
                setDeviceEnrollmentId(data.id);
            } else if (data.type === 'reboot') {
                setBlackOverlayOpacity(1);
                if (data.immediate) window.location.reload();
                else setTimeout(() => window.location.reload(), Math.random() * 1000 + 2000);
            }
        });
        let frameId: number;
        const loop = () => {
            const serverTime = engine?.getServerTime() ?? Date.now();
            engine?.layers.forEach((layer) => {
                if (!layer.el) return;
                if (layer.type === 'graph') {
                    networkRenderers.get(layer.numericId)?.(
                        engine.calculateCurrentPosition(layer),
                        layer.config.visible
                    );
                    return;
                }
                if (!layer.config.visible) {
                    layer.el.style.opacity = '0';
                    layer.visible = false;
                    return;
                }

                const pos = engine.calculateCurrentPosition(layer);
                const effectivePos =
                    layer.type === 'line'
                        ? (() => {
                              const bounds = getLineBounds(getLinePaths(layer).flat());
                              if (!bounds) return pos;
                              return {
                                  ...pos,
                                  cx: bounds.cx,
                                  cy: bounds.cy,
                                  width: bounds.width,
                                  height: bounds.height
                              };
                          })()
                        : pos;

                const { x: radiusX, y: radiusY } = getLayerCullingRadii(layer, effectivePos);

                // Protect against network NaN poisoning
                if (isNaN(radiusX) || isNaN(radiusY)) return;

                // 4. Evaluate against the screen viewport
                const isVisible =
                    effectivePos.cx + radiusX > myViewport.x &&
                    effectivePos.cx - radiusX < myViewport.x + myViewport.w &&
                    effectivePos.cy + radiusY > myViewport.y &&
                    effectivePos.cy - radiusY < myViewport.y + myViewport.h;

                if (isVisible) {
                    const localX = effectivePos.cx - effectivePos.width / 2 - myViewport.x;
                    const localY = effectivePos.cy - effectivePos.height / 2 - myViewport.y;

                    layer.visible = true;
                    layer.el.style.width = `${effectivePos.width}px`;
                    layer.el.style.height = `${effectivePos.height}px`;
                    const activeEffect =
                        engine?.clockSynced && (layer.type === 'shape' || layer.type === 'line')
                            ? layer.effect
                            : undefined;
                    const effectFrame =
                        activeEffect && activeEffect !== 'none'
                            ? getShapeEffectFrame(
                                  activeEffect,
                                  serverTime,
                                  layer.type === 'shape' || layer.type === 'line'
                                      ? layer.effectSettings
                                      : undefined
                              )
                            : null;
                    const effectScale = layer.type === 'shape' ? (effectFrame?.scale ?? 1) : 1;
                    layer.el.style.transform = `translate3d(${localX}px, ${localY}px, 0) rotate(${effectivePos.rotation}deg) scale(${effectivePos.scaleX * effectScale}, ${effectivePos.scaleY * effectScale})`;
                    layer.el.style.opacity = '1';
                    if (layer.type === 'shape') {
                        const base = layer.el.querySelector<SVGElement>('[data-shape-outline]');
                        if (base)
                            base.style.strokeWidth =
                                activeEffect === 'reveal' &&
                                effectFrame &&
                                effectFrame.revealProgress < 1
                                    ? '0'
                                    : '';
                        const focus = layer.el.querySelector<SVGSVGElement>('[data-shape-focus]');
                        if (focus) {
                            focus.style.opacity = String(
                                activeEffect === 'focus' ? (effectFrame?.focusOpacity ?? 0) : 0
                            );
                            focus.style.transform = `scale(${effectFrame ? effectFrame.focusScale / effectFrame.scale : 1})`;
                        }
                        layer.el
                            .querySelectorAll<SVGSVGElement>('[data-shape-ping]')
                            .forEach((ring, index) => {
                                const values =
                                    activeEffect === 'ping' ? effectFrame?.rings[index] : undefined;
                                ring.style.opacity = String(values?.opacity ?? 0);
                                ring.style.transform = `scale(${values && effectFrame ? values.scale / effectFrame.scale : 1})`;
                            });
                        const outline =
                            activeEffect === 'travel' || activeEffect === 'reveal'
                                ? getShapeOutline(
                                      layer.shape,
                                      layer.config.width,
                                      layer.config.height,
                                      layer.cornerRadius
                                  )
                                : null;
                        const travel =
                            layer.el.querySelector<SVGPolylineElement>('[data-shape-travel]');
                        if (travel && outline && activeEffect === 'travel' && effectFrame) {
                            const segment =
                                (outline.total *
                                    getShapeEffectSettings(layer.effectSettings).segmentLength) /
                                100;
                            travel.setAttribute(
                                'stroke-dasharray',
                                `${segment} ${Math.max(1, outline.total - segment)}`
                            );
                            travel.setAttribute(
                                'stroke-dashoffset',
                                String(-outline.total * effectFrame.travelProgress)
                            );
                            travel.style.opacity = String(effectFrame.travelOpacity);
                        } else if (travel) travel.style.opacity = '0';
                        const reveal =
                            layer.el.querySelector<SVGPolylineElement>('[data-shape-reveal]');
                        if (reveal && outline && activeEffect === 'reveal' && effectFrame) {
                            const points = partialShapeOutline(
                                outline,
                                effectFrame.revealProgress,
                                layer.effectSettings?.direction === 'reverse'
                            );
                            const pairs = [];
                            for (let i = 0; i < points.length; i += 2)
                                pairs.push(`${points[i]},${points[i + 1]}`);
                            reveal.setAttribute('points', pairs.join(' '));
                            reveal.style.opacity = effectFrame.revealProgress >= 1 ? '0' : '1';
                        } else if (reveal) reveal.style.opacity = '0';
                    } else if (layer.type === 'line') {
                        const paths = getLinePaths(layer);
                        layer.el
                            .querySelectorAll<SVGPolylineElement>('[data-line-travel]')
                            .forEach((travel, index) => {
                                const points = paths[index];
                                if (!points || activeEffect !== 'travel' || !effectFrame) {
                                    travel.style.opacity = '0';
                                    return;
                                }
                                const length = getPolylineLength(points);
                                const segment =
                                    (length *
                                        getShapeEffectSettings(layer.effectSettings)
                                            .segmentLength) /
                                    100;
                                travel.setAttribute(
                                    'stroke-dasharray',
                                    `${segment} ${Math.max(1, length - segment)}`
                                );
                                travel.setAttribute(
                                    'stroke-dashoffset',
                                    String(-length * effectFrame.travelProgress)
                                );
                                travel.style.opacity = String(effectFrame.travelOpacity);
                            });
                    }
                    if (layer.type === 'map') {
                        mapRenderers.get(layer.numericId)?.({
                            ...layer.config,
                            ...effectivePos
                        });
                    }
                } else {
                    layer.visible = false;
                    layer.el.style.opacity = '0';
                }
            });
            frameId = requestAnimationFrame(loop);
        };

        frameId = requestAnimationFrame(loop);
        return () => {
            unsubscribe?.();
            cancelAnimationFrame(frameId);
        };
    }, [engine, myViewport, mapRenderers, networkRenderers]);

    useEffect(() => {
        const deviceId = deviceEnrollmentId?.trim();
        if (!deviceId) return;
        let cancelled = false;
        Promise.resolve()
            .then(async () => {
                const identity = await getOrCreateDeviceIdentity('wall');
                const signature = await identity.signPayload(deviceId);
                const payload = JSON.stringify({
                    // schema: 'gem://',
                    // kind: 'wall',
                    did: deviceId,
                    sig: signature
                });
                return QRCode.toDataURL(payload, {
                    margin: 0,
                    width: 240,
                    errorCorrectionLevel: 'L',
                    color: {
                        dark: '#939393FF',
                        light: '#00000000'
                    }
                });
            })
            .then((url) => {
                if (!cancelled) setEnrollmentQrDataUrl(url);
            })
            .catch(() => {
                if (!cancelled) setEnrollmentQrDataUrl(null);
            });
        return () => {
            cancelled = true;
        };
    }, [deviceEnrollmentId]);

    useEffect(() => {
        return () => {
            clearFadeTimer();
            clearIframeGate();
            clearPresentation();
        };
    }, []);

    useEffect(() => {
        const urlsToCheck = Array.from(
            new Set(
                layers.flatMap((layer) => {
                    if (
                        layer.type !== 'web' ||
                        layer.proxy === true ||
                        typeof layer.url !== 'string' ||
                        !/^https?:\/\//i.test(layer.url)
                    ) {
                        return [];
                    }
                    return [layer.url.trim()];
                })
            )
        ).filter((url) => frameabilityByUrl[url] === undefined);

        if (urlsToCheck.length === 0) return;

        let cancelled = false;
        for (const url of urlsToCheck) {
            signedFetch(
                `/api/proxy?check=1&url=${encodeURIComponent(url)}`,
                undefined,
                wallId ? { deviceKind: 'wall', wallId } : undefined
            )
                .then((res) => res.json())
                .then((data: { ok?: boolean; reason?: string; fallback?: string }) => {
                    if (cancelled) return;
                    setFrameabilityByUrl((prev) => {
                        if (prev[url] !== undefined) return prev;
                        return {
                            ...prev,
                            [url]: {
                                ok: data.ok === true,
                                reason: data.reason,
                                fallback: data.fallback
                            }
                        };
                    });
                })
                .catch(() => {
                    if (cancelled) return;
                    setFrameabilityByUrl((prev) => {
                        if (prev[url] !== undefined) return prev;
                        return {
                            ...prev,
                            [url]: {
                                ok: false,
                                reason: 'network_error',
                                fallback: '/web-nonet?l=wall'
                            }
                        };
                    });
                });
        }

        return () => {
            cancelled = true;
        };
    }, [layers, frameabilityByUrl, wallId]);

    if (deviceEnrollmentId) {
        return (
            <div className="flex h-screen w-screen flex-col items-center justify-center gap-5 bg-neutral-900 px-6 text-neutral-500">
                <TriangleDashedIcon size={56} weight="thin" />
                <p className="text-center text-xl font-medium">
                    This screen hasn't been registered yet
                </p>
                <div className="flex flex-col items-center p-10">
                    {enrollmentQrDataUrl ? (
                        <img
                            src={enrollmentQrDataUrl}
                            alt="Device enrollment QR code"
                            loading="eager"
                            fetchPriority="high"
                            decoding="async"
                            width={200}
                            height={200}
                        />
                    ) : null}
                </div>
            </div>
        );
    }

    if (isClient && hasMissingParams)
        return (
            <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-neutral-900 text-neutral-400">
                <TriangleDashedIcon size={64} weight="thin" />
                <p className="text-lg">This screen hasn't been assigned a position yet</p>
            </div>
        );

    const stage = layers
        .filter((layer) => layer.config.visible)
        .map((layer) => {
            // Share the exact same spatial and registry logic across both media types
            const commonProps = {
                ref: (el: HTMLElement | null) => {
                    if (el) engine?.registerLayer(layer, el);
                },
                style: {
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    transformOrigin: '50% 50%',
                    // transition: 'all .1s ease-out',
                    width: `${layer.config.width}px`,
                    height: `${layer.config.height}px`,
                    maxWidth: 'none',
                    maxHeight: 'none',
                    filter: toCssFilterString(layer.config.filters),
                    zIndex: layer.config.zIndex
                } as CSSProperties
            };

            if (layer.type === 'graph') {
                return (
                    <WallNetworkLayer
                        key={layer.numericId}
                        layer={layer}
                        engine={engine}
                        viewport={myViewport}
                        pixelRatio={physicalScale * (isClient ? window.devicePixelRatio : 1)}
                        renderers={networkRenderers}
                    />
                );
            }

            if (layer.type === 'image')
                return (
                    <div key={layer.numericId} {...commonProps}>
                        {layer.deepZoom ? (
                            <TiledImage
                                image={layer.deepZoom}
                                onReady={() =>
                                    markIframeReady(`img:${layer.numericId}`, iframeGateCycle)
                                }
                            />
                        ) : (
                            <img
                                src={layer.url}
                                alt={`Layer ${layer.numericId}`}
                                loading="eager"
                                fetchPriority="high"
                                width="100%"
                                height="100%"
                                decoding="async"
                                className="block h-full w-full object-fill"
                                onLoad={() =>
                                    markIframeReady(`img:${layer.numericId}`, iframeGateCycle)
                                }
                                onError={() =>
                                    markIframeReady(`img:${layer.numericId}`, iframeGateCycle)
                                }
                            />
                        )}
                    </div>
                );

            if (layer.type === 'text') {
                return (
                    <div
                        key={layer.numericId}
                        {...commonProps}
                        style={{
                            ...commonProps.style,
                            ...TEXT_BASE_STYLE,
                            overflow: 'hidden'
                        }}
                        dangerouslySetInnerHTML={{ __html: layer.textHtml }}
                    />
                );
            }

            if (layer.type === 'map') {
                if (!projectId) return null;
                return (
                    <MapWrapper
                        key={layer.numericId}
                        {...commonProps}
                        layer={layer}
                        projectId={projectId}
                        pixelRatio={physicalScale * (isClient ? window.devicePixelRatio : 1)}
                        wall={{ viewport: myViewport, renderers: mapRenderers }}
                    />
                );
            }

            if (layer.type === 'web') {
                const webScale = layer.scale || 1;
                const shouldProxy =
                    layer.proxy === true && !!layer.url && /^https?:\/\//i.test(layer.url);
                const normalizedUrl = (layer.url ?? '').trim();
                const hasUsableUrl = !!normalizedUrl && /^https?:\/\//i.test(normalizedUrl);
                const frameability =
                    hasUsableUrl && layer.proxy !== true
                        ? (frameabilityByUrl[normalizedUrl] ?? null)
                        : null;
                const fallbackFromPrecheck =
                    frameability && !frameability.ok
                        ? (frameability.fallback ?? '/web-nonet?l=wall')
                        : null;
                const iframeSrc = shouldProxy
                    ? `/api/proxy?url=${encodeURIComponent(normalizedUrl)}`
                    : hasUsableUrl && frameability === null
                      ? '/web-placeholder?l=wall'
                      : hasUsableUrl && frameability?.ok === true
                        ? normalizedUrl
                        : (fallbackFromPrecheck ?? '/web-nonet?l=wall');
                const iframeProps = {
                    ref: commonProps.ref,
                    style: {
                        ...commonProps.style,
                        width: `${layer.config.width / webScale}px`,
                        height: `${layer.config.height / webScale}px`,
                        cursor: 'none',
                        pointerEvents: 'none' as const,
                        transform: `scale(${webScale})`,
                        transformOrigin: '0 0'
                    }
                };
                return (
                    <iframe
                        key={`${layer.numericId}:${iframeGateCycle}`}
                        {...iframeProps}
                        src={iframeSrc}
                        title={`Web layer ${layer.numericId}`}
                        sandbox={resolveIframeSandbox(iframeSrc)}
                        onLoad={() => {
                            markIframeReady(`web:${layer.numericId}`, iframeGateCycle);
                        }}
                        onError={(e) => {
                            markIframeReady(`web:${layer.numericId}`, iframeGateCycle);
                            const iframe = e.currentTarget;
                            if (
                                !iframe.src.includes('/web-nonet') &&
                                !iframe.src.includes('/web-corsissue')
                            ) {
                                const fallback = '/web-nonet?l=wall';
                                iframe.setAttribute('sandbox', resolveIframeSandbox(fallback));
                                iframe.src = fallback;
                            }
                        }}
                        className="bg-background"
                    />
                );
            }

            if (layer.type === 'video')
                return (
                    <video
                        key={layer.numericId}
                        {...commonProps}
                        ref={(el) => {
                            if (!el) return;
                            engine?.registerLayer(layer, el);
                            markVideoReady(el, layer.numericId, iframeGateCycle);
                        }}
                        src={layer.url}
                        preload="auto"
                        muted
                        playsInline
                        loop={layer.loop ?? true}
                        onLoadedData={(event) =>
                            markVideoReady(event.currentTarget, layer.numericId, iframeGateCycle)
                        }
                        onSeeked={(event) =>
                            markVideoReady(event.currentTarget, layer.numericId, iframeGateCycle)
                        }
                        onCanPlay={(event) =>
                            markVideoReady(event.currentTarget, layer.numericId, iframeGateCycle)
                        }
                        className="object-fill"
                    />
                );

            if (layer.type === 'line') {
                const linePaths = getLinePaths(layer);
                const bounds = getLineBounds(linePaths.flat());
                if (!bounds) return null;
                return (
                    <div
                        key={layer.numericId}
                        {...commonProps}
                        className="origin-top-left"
                        style={{
                            ...commonProps.style,
                            width: `${bounds.width}px`,
                            height: `${bounds.height}px`
                        }}
                    >
                        <svg
                            width={bounds.width}
                            height={bounds.height}
                            className="overflow-visible"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            {linePaths.map((line, pathIndex) => {
                                const points = [];
                                for (let i = 0; i < line.length; i += 2) {
                                    points.push(
                                        `${Math.round(line[i] - bounds.cx + bounds.width / 2)},${Math.round(line[i + 1] - bounds.cy + bounds.height / 2)}`
                                    );
                                }
                                return (
                                    <g key={`line-path-${pathIndex}`}>
                                        <polyline
                                            points={points.join(' ')}
                                            fill="none"
                                            stroke={layer.strokeColor}
                                            strokeWidth={layer.strokeWidth}
                                            strokeDasharray={layer.strokeDash.join(' ')}
                                            strokeDashoffset={(layer.strokeDash[0] ?? 0) / 2}
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        />
                                        {layer.effect === 'travel' ? (
                                            <polyline
                                                data-line-travel=""
                                                points={points.join(' ')}
                                                fill="none"
                                                stroke={
                                                    getShapeEffectSettings(layer.effectSettings)
                                                        .accentColor
                                                }
                                                strokeWidth={Math.max(3, layer.strokeWidth + 2)}
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                                opacity={0}
                                            />
                                        ) : null}
                                    </g>
                                );
                            })}
                        </svg>
                    </div>
                );
            }

            if (layer.type === 'shape') {
                const overlayStyle: CSSProperties = {
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    overflow: 'visible',
                    pointerEvents: 'none',
                    transformOrigin: '50% 50%'
                };
                const settings = getShapeEffectSettings(layer.effectSettings);
                const outline =
                    layer.effect === 'travel' || layer.effect === 'reveal'
                        ? getShapeOutline(
                              layer.shape,
                              layer.config.width,
                              layer.config.height,
                              layer.cornerRadius
                          )
                        : null;
                const effectOverlay =
                    layer.effect === 'focus' ? (
                        <svg
                            data-shape-focus=""
                            width={layer.config.width}
                            height={layer.config.height}
                            xmlns="http://www.w3.org/2000/svg"
                            style={{ ...overlayStyle, opacity: 0 }}
                        >
                            <WallShapePath layer={layer} overlay />
                        </svg>
                    ) : layer.effect === 'ping' ? (
                        <>
                            {Array.from({ length: settings.ringCount }, (_, index) => (
                                <svg
                                    key={index}
                                    data-shape-ping=""
                                    width={layer.config.width}
                                    height={layer.config.height}
                                    style={{ ...overlayStyle, opacity: 0 }}
                                >
                                    <WallShapePath layer={layer} overlay />
                                </svg>
                            ))}
                        </>
                    ) : outline ? (
                        <svg
                            width={layer.config.width}
                            height={layer.config.height}
                            style={overlayStyle}
                        >
                            <polyline
                                data-shape-travel={layer.effect === 'travel' ? '' : undefined}
                                data-shape-reveal={layer.effect === 'reveal' ? '' : undefined}
                                points={
                                    layer.effect === 'travel'
                                        ? outline.points.map(({ x, y }) => `${x},${y}`).join(' ')
                                        : ''
                                }
                                fill="none"
                                stroke={settings.accentColor}
                                strokeWidth={
                                    layer.effect === 'reveal'
                                        ? layer.strokeWidth
                                        : Math.max(3, layer.strokeWidth + 2)
                                }
                                strokeDasharray={
                                    layer.effect === 'reveal'
                                        ? layer.strokeDash.join(' ')
                                        : undefined
                                }
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                opacity={0}
                            />
                        </svg>
                    ) : null;
                return (
                    <div key={layer.numericId} {...commonProps}>
                        <svg
                            width={layer.config.width}
                            height={layer.config.height}
                            className="overflow-visible"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <WallShapePath layer={layer} />
                        </svg>
                        {effectOverlay}
                    </div>
                );
            }
            return null;
        });

    const stageContent = (() => {
        if (!customRenderUrl) return stage;
        const serveLaunchReady =
            !!customRenderProjectId &&
            serveLaunch?.projectId === customRenderProjectId &&
            serveLaunch.bindingId === customRenderBindingId;
        const finalSrc = serveLaunchReady
            ? (() => {
                  const launchUrl = new URL(serveLaunch.url);
                  if (!customRenderCompat) {
                      launchUrl.searchParams.set('c', String(col));
                      launchUrl.searchParams.set('r', String(row));
                  }
                  return launchUrl.toString();
              })()
            : 'about:blank';
        const worldWidth = screenWidth * columns;
        const worldHeight = screenHeight * rows;
        const statusText =
            serveLaunchStatus === 'binding'
                ? 'Binding wall…'
                : serveLaunchStatus === 'authorizing'
                  ? 'Authorizing demo…'
                  : serveLaunchStatus === 'loading'
                    ? 'Loading demo…'
                    : serveLaunchStatus === 'failed'
                      ? `Demo launch failed (${serveLaunchErrorCode ?? 'unknown'}); retrying…`
                      : null;
        return (
            <>
                <iframe
                    key={`custom-render:${customRenderBindingId ?? 'none'}:${serveGrantRetryCycle}:${serveLaunchReady ? 'launch' : 'pending'}`}
                    title="Custom Render Wall"
                    src={finalSrc}
                    sandbox={resolveIframeSandbox(finalSrc)}
                    style={{
                        position: 'absolute',
                        top: customRenderCompat ? `${-myViewport.y}px` : 0,
                        left: customRenderCompat ? `${-myViewport.x}px` : 0,
                        width: customRenderCompat ? `${worldWidth}px` : `${screenWidth}px`,
                        height: customRenderCompat ? `${worldHeight}px` : `${screenHeight}px`,
                        cursor: 'none',
                        pointerEvents: 'none',
                        border: 'none'
                    }}
                    allow="autoplay; fullscreen"
                    onLoad={() => {
                        if (serveLaunchReady) {
                            markIframeReady('custom-render', iframeGateCycle);
                            const bindingId = customRenderBindingId;
                            if (!bindingId) {
                                setServeLaunchStatus('ready');
                                return;
                            }
                            const reportKey = `${bindingId}:${serveGrantRetryCycle}`;
                            if (lastReportedServeFrameRef.current === reportKey) return;
                            lastReportedServeFrameRef.current = reportKey;
                            window.requestAnimationFrame(() =>
                                window.requestAnimationFrame(() => {
                                    if (serveHydrateRef.current?.bindingId !== bindingId) return;
                                    const elapsedMs =
                                        performance.now() - serveHydrateRef.current.startedAt;
                                    setServeLaunchStatus('ready');
                                    engine?.sendJSON({
                                        type: 'wall_serve_loaded',
                                        bindingId,
                                        elapsedMs
                                    });
                                    console.info(
                                        '[ServeTiming]',
                                        JSON.stringify({
                                            stage: 'iframe-load',
                                            traceId: serveLaunch.traceId,
                                            durationMs: Math.round(elapsedMs)
                                        })
                                    );
                                })
                            );
                        }
                    }}
                    onError={() => {
                        if (serveLaunchReady) {
                            setServeLaunchStatus('failed');
                            setServeLaunchErrorCode('iframe-load-failed');
                            markIframeReady('custom-render', iframeGateCycle);
                        }
                    }}
                />
                {statusText && (
                    <div
                        className="absolute inset-0 flex items-center justify-center bg-neutral-900 text-lg text-neutral-300"
                        style={{ pointerEvents: 'none' }}
                    >
                        {statusText}
                    </div>
                )}
            </>
        );
    })();

    const backgroundLayer = layers.find(
        (l): l is Extract<LayerWithWallComponentState, { type: 'background' }> =>
            l.type === 'background' && l.config.visible
    );
    const physicalLeft = (physicalViewport.width - screenWidth * physicalScale) / 2;
    const physicalTop = (physicalViewport.height - screenHeight * physicalScale) / 2;

    return (
        <div className="absolute inset-0 z-50 m-0 cursor-none overflow-hidden bg-black">
            <div
                className="absolute overflow-hidden bg-black"
                style={{
                    left: physicalLeft,
                    top: physicalTop,
                    width: screenWidth,
                    height: screenHeight,
                    transform: `scale(${physicalScale})`,
                    transformOrigin: 'top left'
                }}
            >
                {/* Visual Debugger: Shows the Screen ID in the corner */}
                {showVisualDebugger ? (
                    <div
                        className="min-blend-plus-lighter absolute top-2 left-2 z-1000000 border-2 border-red-800 p-2 font-mono text-gray-500"
                        style={{
                            width: `${screenWidth - 2 * 10}px`,
                            height: `${screenHeight - 2 * 10}px`
                        }}
                    >
                        SCREEN&gt; C:{col} R:{row}
                    </div>
                ) : null}
                {backgroundLayer && (
                    <WallBackgroundCanvas
                        layer={backgroundLayer}
                        col={col}
                        row={row}
                        layout={stageLayout}
                        getNow={engine ? () => engine.getServerTime() : Date.now}
                    />
                )}
                {stageContent}
            </div>
            <div
                className="pointer-events-none absolute inset-0 z-1000001 bg-black"
                style={{
                    opacity: blackOverlayOpacity,
                    transition: `opacity ${HYDRATE_FADE_MS}ms linear`
                }}
            />
        </div>
    );
}

// --- VITE HMR DEFENSE STRATEGY ---
if (import.meta.hot) {
    import.meta.hot.dispose(() => {
        if (typeof window !== 'undefined') {
            window.__WALL_RELOADING__ = true;
        }
    });
}
