'use client';

import { TriangleDashedIcon } from '@phosphor-icons/react';
import { DEFAULT_STAGE_LAYOUT, type StageLayout } from '@repo/db/schema';
import { createFileRoute } from '@tanstack/react-router';
import QRCode from 'qrcode';
import { useEffect, useState, useMemo, useRef, type CSSProperties } from 'react';

import { MapWrapper, type WallMapRenderer } from '~/components/MapWrapper';
import { SpatialLayer } from '~/components/SpatialLayer';
import { TiledImage } from '~/components/TiledImage';
import { TimedImage } from '~/components/TimedImage';
import { TimingOverlay } from '~/components/TimingOverlay';
import { WallBackgroundCanvas } from '~/components/WallBackgroundCanvas';
import { WorkspaceFrame } from '~/components/WorkspaceFrame';
import { useWallFonts } from '~/hooks/useWallFonts';
import { getOrCreateDeviceIdentity } from '~/lib/deviceIdentity';
import { resolveIframeSandbox } from '~/lib/iframeSandbox';
import { toCssFilterString } from '~/lib/layerFilters';
import type { Sample } from '~/lib/layerWindow';
import { poseAt } from '~/lib/motion';
import { signedFetch } from '~/lib/signedFetch';
import { navigateSlide, type Placement } from '~/lib/slideNavigation';
import { getCullingPadding, getLineBounds } from '~/lib/stageGeometry';
import { TEXT_BASE_STYLE } from '~/lib/textRenderConfig';
import { getLinePaths, type LayerWithWallComponentState } from '~/lib/types';
import { WallEngine, type Viewport } from '~/lib/wallEngine';

const HYDRATE_FADE_MS = 1000;
const HYDRATE_IFRAME_TIMEOUT_MS = 2000;
const WALL_MEDIA_COOKIE_REFRESH_MS = 60 * 60 * 1000;

type HydrateScopeContext = {
    projectId?: string;
    commitId?: string;
    slideId?: string;
};
type HydrateStagePayload = {
    programPreview?: boolean;
    program?: import('~/lib/types').SlideProgram;
    navigation?: import('~/lib/slideNavigation').Navigation;
    layers: LayerWithWallComponentState[];
    customRenderUrl?: string;
    customRenderCompat: boolean;
    customRenderProxy: boolean;
    layout: StageLayout;
} & HydrateScopeContext;

export const Route = createFileRoute('/wall/')({
    head: () => ({
        meta: [{ title: 'Wall Display · Vizzy Studio' }]
    }),
    component: WallApp
});

function WallApp() {
    const [layers, setLayers] = useState<LayerWithWallComponentState[]>([]);
    const [placement, setPlacement] = useState<Placement>();
    const [previewing, setPreviewing] = useState(false);
    const [workspaceCommit, setWorkspaceCommit] = useState<string>();
    const [projectId, setProjectId] = useState<string>();
    const [customRenderUrl, setCustomRenderUrl] = useState<string | undefined>();
    const [customRenderCompat, setCustomRenderCompat] = useState(false);
    const [customRenderProxy, setCustomRenderProxy] = useState(false);
    const [stageLayout, setStageLayout] = useState<StageLayout>({ ...DEFAULT_STAGE_LAYOUT });
    const { columns, rows, screenWidth, screenHeight } = stageLayout;
    const [physicalViewport, setPhysicalViewport] = useState({
        width: screenWidth,
        height: screenHeight
    });
    const [spatial] = useState(() => new Map<number, Sample>());
    const [mapRenderers] = useState(() => new Map<number, WallMapRenderer>());
    const physicalScale = Math.min(
        physicalViewport.width / Math.max(1, screenWidth),
        physicalViewport.height / Math.max(1, screenHeight)
    );
    const [blackOverlayOpacity, setBlackOverlayOpacity] = useState(1);
    const motionEpoch = useRef<number | null>(null);
    const [imageEpoch, setImageEpoch] = useState<number | null>(null);
    const [iframeGateCycle, setIframeGateCycle] = useState(0);
    const [boundProjectId, setBoundProjectId] = useState<string | null>(null);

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
    const stageHydrateRef = useRef<((next: HydrateStagePayload) => void) | null>(null);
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

    const countExpectedGatedResources = (
        nextLayers: LayerWithWallComponentState[],
        nextCustomRenderUrl?: string
    ) => {
        if (nextCustomRenderUrl) return 1;
        return nextLayers.filter(
            (layer) => layer.config.visible && (layer.type === 'web' || layer.type === 'image')
        ).length;
    };

    const hasHydrateContent = (next: HydrateStagePayload) =>
        !!next.program ||
        !!next.customRenderUrl ||
        next.layers.some((layer) => layer.config.visible);

    const shouldFadeHydrate = (next: HydrateStagePayload) => {
        const prev = lastHydrateContextRef.current;
        const nextHasContent = hasHydrateContent(next);

        if (prev.hasContent !== nextHasContent) return true;
        if (!prev.hasContent && !nextHasContent) return false;

        return prev.projectId !== next.projectId || prev.commitId !== next.commitId;
    };

    const applyHydrateContent = (next: HydrateStagePayload) => {
        engine?.clearLayers();
        motionEpoch.current = next.navigation?.effectiveAt ?? null;
        setImageEpoch(motionEpoch.current);
        setLayers(next.layers);
        setProjectId(next.projectId);
        setPlacement((last) => navigateSlide(last, next));
        setPreviewing(!!next.programPreview);
        setWorkspaceCommit(next.commitId);
        setBoundProjectId(next.projectId ?? null);
        setCustomRenderUrl(next.customRenderUrl);
        setCustomRenderCompat(next.customRenderCompat);
        setCustomRenderProxy(next.customRenderProxy);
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

    const stageHydrate = (next: HydrateStagePayload) => {
        if (transitionPhaseRef.current !== 'visible') {
            queuedHydrateRef.current = next;
            return;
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
                beginFadeIn();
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
                timeoutId: window.setTimeout(() => {
                    beginFadeIn();
                }, HYDRATE_IFRAME_TIMEOUT_MS)
            };
        }, HYDRATE_FADE_MS);
    };
    const markIframeReady = (gateKey: string, cycle: number) => {
        const gate = iframeGateRef.current;
        if (!gate || gate.cycle !== cycle) return;
        gate.loadedKeys.add(gateKey);
        if (gate.loadedKeys.size >= gate.expected) {
            beginFadeIn();
        }
    };

    useEffect(() => {
        stageHydrateRef.current = stageHydrate;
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
        const unsubscribe = engine?.subscribeToLayoutUpdates((data) => {
            if (data.type === 'hydrate') {
                stageHydrateRef.current?.({
                    layers: data.layers,
                    programPreview: data.programPreview,
                    program: data.program,
                    navigation: data.navigation,
                    customRenderUrl: data.customRender?.url,
                    customRenderCompat: Boolean(data.customRender?.compat),
                    customRenderProxy: Boolean(data.customRender?.proxy),
                    layout: data.layout ?? { ...DEFAULT_STAGE_LAYOUT },
                    projectId: data.projectId,
                    commitId: data.commitId,
                    slideId: data.slideId
                });
            } else if (data.type === 'upsert_layer') {
                if (!data.layer.config.visible) engine?.removeLayer(data.layer.numericId);
                setLayers((prev) => {
                    const existing = prev.find((l) => l.numericId === data.layer.numericId);
                    const nextLayer =
                        existing?.type === 'video' && data.layer.type === 'video'
                            ? { ...data.layer, playback: existing.playback ?? data.layer.playback }
                            : data.layer;
                    return [...prev.filter((l) => l.numericId !== data.layer.numericId), nextLayer];
                });
            } else if (data.type === 'delete_layer') {
                engine?.removeLayer(data.numericId);
                setLayers((prev) => prev.filter((l) => l.numericId !== data.numericId));
            } else if (data.type === 'device_enrollment') {
                setDeviceEnrollmentId(data.id);
            } else if (data.type === 'reboot') {
                setBlackOverlayOpacity(1);
                if (data.immediate) window.location.reload();
                else setTimeout(() => window.location.reload(), Math.random() * 1000 + 2000);
            }
        });
        engine?.invalidateViewport();
        let frameId: number;
        const loop = (frame = performance.now()) => {
            const now = engine?.frameTime(frame) ?? Date.now();
            const shadow = engine?.spatialShadow;
            engine?.renderLayers(now, (layer) => {
                if (!layer.el) return;
                if (!layer.config.visible) {
                    layer.el.style.opacity = '0';
                    layer.visible = false;
                    return;
                }

                const base = engine.calculateCurrentPosition(layer, now);
                const track = layer.config.motion;
                const pose =
                    track &&
                    motionEpoch.current !== null &&
                    (layer.type === 'text' || layer.type === 'shape')
                        ? poseAt(track, now - motionEpoch.current)
                        : null;
                const pos = pose
                    ? {
                          ...base,
                          cx: base.cx + pose.dx,
                          cy: base.cy + pose.dy,
                          rotation: base.rotation + pose.turn
                      }
                    : base;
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

                // --- UPGRADED CLIENT-SIDE CULLING MATH (Rotated AABB) ---
                // 1. Get the scaled width and height
                const sw = Math.abs(effectivePos.width * effectivePos.scaleX);
                const sh = Math.abs(effectivePos.height * effectivePos.scaleY);

                // 2. Convert degrees to radians for JS Math functions
                const rad = effectivePos.rotation * (Math.PI / 180);

                // 3. Calculate the true dynamic bounding box of the rotated rectangle
                const cullingPadding = getCullingPadding(layer, effectivePos);
                const radiusX =
                    (sw / 2) * Math.abs(Math.cos(rad)) +
                    (sh / 2) * Math.abs(Math.sin(rad)) +
                    cullingPadding;
                const radiusY =
                    (sw / 2) * Math.abs(Math.sin(rad)) +
                    (sh / 2) * Math.abs(Math.cos(rad)) +
                    cullingPadding;

                // Protect against network NaN poisoning
                if (isNaN(radiusX) || isNaN(radiusY)) return;

                // 4. Evaluate against the screen viewport
                const isVisible =
                    effectivePos.cx + radiusX > myViewport.x &&
                    effectivePos.cx - radiusX < myViewport.x + myViewport.w &&
                    effectivePos.cy + radiusY > myViewport.y &&
                    effectivePos.cy - radiusY < myViewport.y + myViewport.h;

                shadow?.observe(layer.numericId, effectivePos, isVisible, cullingPadding, now);
                const resample = spatial.get(layer.numericId)?.(
                    effectivePos,
                    layer.targetPos,
                    myViewport,
                    isVisible,
                    frame
                );
                if (isVisible) {
                    const localX = effectivePos.cx - effectivePos.width / 2 - myViewport.x;
                    const localY = effectivePos.cy - effectivePos.height / 2 - myViewport.y;

                    layer.visible = true;
                    layer.el.style.width = `${effectivePos.width}px`;
                    layer.el.style.height = `${effectivePos.height}px`;
                    layer.el.style.transform = `translate3d(${localX}px, ${localY}px, 0) rotate(${effectivePos.rotation}deg) scale(${effectivePos.scaleX}, ${effectivePos.scaleY})`;
                    layer.el.style.opacity = String(pose?.opacity ?? 1);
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
                return resample;
            });
            frameId = requestAnimationFrame(loop);
        };

        frameId = requestAnimationFrame(loop);
        return () => {
            unsubscribe?.();
            cancelAnimationFrame(frameId);
        };
    }, [engine, myViewport, mapRenderers, spatial]);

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

            if (layer.type === 'image')
                return (
                    <div key={layer.numericId} {...commonProps}>
                        <SpatialLayer
                            id={layer.numericId}
                            registry={spatial}
                            engine={engine}
                            skip={() => markIframeReady('img:' + layer.numericId, iframeGateCycle)}
                        >
                            {(visibility) =>
                                layer.deepZoom ? (
                                    <TiledImage
                                        image={layer.deepZoom}
                                        onReady={() => {
                                            visibility.ready();
                                            markIframeReady(
                                                `img:${layer.numericId}`,
                                                iframeGateCycle
                                            );
                                        }}
                                    />
                                ) : engine &&
                                  imageEpoch !== null &&
                                  (layer.config.timedImage ??
                                      /\.(gif|apng)(?:$|[?#])/i.test(layer.url)) ? (
                                    <TimedImage
                                        key={layer.url + ':' + imageEpoch}
                                        src={layer.url}
                                        engine={engine}
                                        epoch={imageEpoch}
                                        ready={() => {
                                            visibility.ready();
                                            markIframeReady(
                                                `img:${layer.numericId}`,
                                                iframeGateCycle
                                            );
                                        }}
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
                                        onLoad={() => {
                                            visibility.ready();
                                            markIframeReady(
                                                `img:${layer.numericId}`,
                                                iframeGateCycle
                                            );
                                        }}
                                        onError={() =>
                                            markIframeReady(
                                                `img:${layer.numericId}`,
                                                iframeGateCycle
                                            )
                                        }
                                    />
                                )
                            }
                        </SpatialLayer>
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
                if (layer.url.startsWith('vizzy:') && projectId && wallId) {
                    return (
                        <div
                            key={
                                layer.numericId +
                                ':' +
                                iframeGateCycle +
                                JSON.stringify(layer.programValues)
                            }
                            {...commonProps}
                        >
                            <SpatialLayer
                                id={layer.numericId}
                                registry={spatial}
                                engine={engine}
                                skip={() =>
                                    markIframeReady('web:' + layer.numericId, iframeGateCycle)
                                }
                            >
                                {(visibility) => (
                                    <WorkspaceFrame
                                        visibility={visibility}
                                        project={projectId}
                                        commit={workspaceCommit}
                                        wall={wallId}
                                        entry={layer.url.slice(6)}
                                        slide={placement?.event}
                                        context={{
                                            col,
                                            row,
                                            layout: stageLayout,
                                            parameters: layer.programValues
                                        }}
                                        ready={() =>
                                            markIframeReady(
                                                'web:' + layer.numericId,
                                                iframeGateCycle
                                            )
                                        }
                                    />
                                )}
                            </SpatialLayer>
                        </div>
                    );
                }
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
                        src={layer.url}
                        preload="auto"
                        muted
                        playsInline
                        loop={layer.loop ?? true}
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
                                    <polyline
                                        key={`line-path-${pathIndex}`}
                                        points={points.join(' ')}
                                        fill="none"
                                        stroke={layer.strokeColor}
                                        strokeWidth={layer.strokeWidth}
                                        strokeDasharray={layer.strokeDash.join(' ')}
                                        strokeDashoffset={(layer.strokeDash[0] ?? 0) / 2}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                    />
                                );
                            })}
                        </svg>
                    </div>
                );
            }

            if (layer.type === 'shape') {
                if (layer.shape === 'rectangle')
                    return (
                        <div key={layer.numericId} {...commonProps}>
                            <svg
                                width={layer.config.width}
                                height={layer.config.height}
                                className="overflow-visible"
                                xmlns="http://www.w3.org/2000/svg"
                            >
                                <rect
                                    x={0}
                                    y={0}
                                    width={layer.config.width}
                                    height={layer.config.height}
                                    rx={layer.cornerRadius}
                                    ry={layer.cornerRadius}
                                    fill={layer.fill}
                                    stroke={layer.strokeColor}
                                    strokeDasharray={layer.strokeDash.join(' ')}
                                    strokeDashoffset={(layer.strokeDash[0] ?? 0) / 2}
                                    strokeWidth={layer.strokeWidth}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    overflow="visible"
                                    //    rx=""
                                />
                            </svg>
                        </div>
                    );

                if (layer.shape === 'oval')
                    return (
                        <div key={layer.numericId} {...commonProps}>
                            <svg
                                width={layer.config.width}
                                height={layer.config.height}
                                className="overflow-visible"
                                xmlns="http://www.w3.org/2000/svg"
                            >
                                <ellipse
                                    cx={layer.config.width / 2}
                                    cy={layer.config.height / 2}
                                    rx={layer.config.width / 2}
                                    ry={layer.config.height / 2}
                                    fill={layer.fill}
                                    stroke={layer.strokeColor}
                                    strokeDasharray={layer.strokeDash.join(' ')}
                                    strokeWidth={layer.strokeWidth}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    overflow="visible"
                                />
                            </svg>
                        </div>
                    );
            }
            return null;
        });

    const stageContent = (() => {
        if (!customRenderUrl) return stage;
        const iframeSrc = new URL(customRenderUrl);
        if (!customRenderCompat) {
            iframeSrc.searchParams.set('c', String(col));
            iframeSrc.searchParams.set('r', String(row));
        }
        const finalSrc =
            customRenderProxy && /^https?:\/\//i.test(iframeSrc.toString())
                ? `/api/proxy?url=${encodeURIComponent(iframeSrc.toString())}`
                : iframeSrc.toString();
        const worldWidth = screenWidth * columns;
        const worldHeight = screenHeight * rows;
        return (
            <iframe
                key={`custom-render:${iframeGateCycle}`}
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
                    markIframeReady('custom-render', iframeGateCycle);
                }}
                onError={() => {
                    markIframeReady('custom-render', iframeGateCycle);
                }}
            />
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
                {engine && (
                    <TimingOverlay previewing={previewing} engine={engine} col={col} row={row} />
                )}
                {backgroundLayer && (
                    <WallBackgroundCanvas
                        layer={backgroundLayer}
                        col={col}
                        row={row}
                        layout={stageLayout}
                        getNow={engine ? (frame) => engine.frameTime(frame) : Date.now}
                    />
                )}
                {placement?.name && projectId && workspaceCommit && wallId && !customRenderUrl && (
                    <div className="pointer-events-none absolute inset-0 overflow-hidden">
                        <WorkspaceFrame
                            key={placement.key}
                            project={projectId}
                            commit={workspaceCommit}
                            wall={wallId}
                            entry={'slide/' + placement.name}
                            slide={placement.event}
                            context={{ col, row, layout: stageLayout }}
                        />
                    </div>
                )}
                {/* Keep editor z-indices local, below the project surface and wall indicators. */}
                <div className="absolute inset-0 isolate">{stageContent}</div>
                {projectId && workspaceCommit && wallId && (
                    <div className="pointer-events-none absolute inset-0 z-10">
                        <WorkspaceFrame
                            project={projectId}
                            commit={workspaceCommit}
                            wall={wallId}
                            key={placement?.event.launchId}
                            entry="application/Project"
                            slide={placement?.event}
                            context={{ col, row, layout: stageLayout }}
                        />
                    </div>
                )}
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
