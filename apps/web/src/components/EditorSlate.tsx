import Uppy from '@uppy/core';
import Tus from '@uppy/tus';
import type Konva from 'konva';
import type { KonvaEventObject } from 'konva/lib/Node';
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    useLayoutEffect,
    type DragEvent
} from 'react';
import {
    Stage,
    FastLayer,
    Image as KonvaImage,
    Layer as KonvaLayer,
    Transformer,
    Rect,
    Line,
    Ellipse,
    Circle
} from 'react-konva';
import { toast } from 'sonner';

import { getAssetDragMimeType, type AssetLibraryAsset } from '~/components/AssetLibrary';
import { BuiltInStill } from '~/components/BuiltInStill';
import { useEditorReadOnly } from '~/components/editor/editorReadOnly';
import { EditorRequests } from '~/components/editor/EditorRequests';
import { EditorToolOptions } from '~/components/editor/EditorToolOptions';
import { EditorToolRow } from '~/components/editor/EditorToolRow';
import { isTypingTarget } from '~/components/editor/keys';
import { SlideMenu, type SlideMenuPlace } from '~/components/editor/SlideMenu';
import { EditorMapOverlay } from '~/components/EditorMapOverlay';
import { KonvaLineSegments } from '~/components/KonvaLineSegments';
import { KonvaMapLayer } from '~/components/KonvaMapLayer';
import { KonvaStaticImage } from '~/components/KonvaStaticImage';
import { KonvaTextLayer } from '~/components/KonvaTextLayer';
import { KonvaVideo } from '~/components/KonvaVideo';
import { KonvaWebLayer } from '~/components/KonvaWebLayer';
import { PeerCursors } from '~/components/PeerCursors';
import {
    actionForKey,
    pasteInto,
    runAction,
    selectionCentre,
    type ActionId
} from '~/lib/editorActions';
import { EditorEngine } from '~/lib/editorEngine';
import { getStageGridLines, getStageSurface } from '~/lib/editorHelpers';
import {
    applyKeyboardArrowTransform,
    broadcastKeyboardLayerTransform,
    isEditorArrowKey
} from '~/lib/editorKeyboardMovement';
import { dragCompanions, transformLinePoints, translateLayer } from '~/lib/editorLayerMove';
import {
    placeAssetInEditor,
    uploadImageForPlacement,
    readAvailableAssets
} from '~/lib/editorMediaPlacement';
import { clipboardOfEvent, registerMediaUpload, type Point } from '~/lib/editorPaste';
import {
    createEditorPlacementSession,
    waitForMediaReady,
    type EditorPlacementSession
} from '~/lib/editorPlacementSession';
import { getCanvasSelectionModifiers } from '~/lib/editorSelection';
import { useEditorStore } from '~/lib/editorStore';
import type { PlaceKind } from '~/lib/editorStore.types';
import { adjustEraserWidth } from '~/lib/eraser';
import { fitSizeToViewport, MIN_LAYER_DIMENSION } from '~/lib/fitSizeToViewport';
import {
    appendEraserPoint,
    eraseLinePaths,
    getLineEraseFailureMessage,
    type LineEraseGesture
} from '~/lib/lineEraser';
import { getMapPreviewMap } from '~/lib/mapPreviewStore';
import {
    clampMapView,
    classifyMapTouchGesture,
    mapPinchZoomDelta,
    mapPitchDelta,
    mapScrollPitchDelta,
    mapZoomCenterAtLocalPoint,
    type MapTouchGestureKind
} from '~/lib/mapViewGestures';
import { makeUniqueMediaLayerName } from '~/lib/mediaUtils';
import { isTouchEvent } from '~/lib/pointerEvents';
import { snapGridOf, snapSteps } from '~/lib/snapGrid';
import { stageFitScale } from '~/lib/stageFit';
import {
    getAngle,
    getAngleDelta,
    getDistance,
    isCardinalRotation,
    normalizeRotationToQuadrant,
    snapToGrid,
    touchToStagePoint
} from '~/lib/stageGeometry';
import { enableUploadRecovery, scrubInsecureTusResumeEntries } from '~/lib/tusClient';
import { getLinePaths, screenProgramOf, type Layer, type LayerWithEditorState } from '~/lib/types';
import { $createUploadToken } from '~/server/projects.fns';

import { DraftStills, type Capture } from './DraftStills';
import { SelectionTag } from './editor/SelectionTag';
import { SnapGridLines } from './editor/SnapGridLines';
import { SlatePreview } from './SlatePreview';
import { useImagePinch } from './useImagePinch';

/** The action each armed insert tool runs at the pressed point. */
const PLACE_ACTIONS: Record<PlaceKind, ActionId> = {
    text: 'add-text',
    rectangle: 'add-rectangle',
    oval: 'add-oval'
};

/**
 * `cx`/`cy` always address a layer's centre. Konva draws an Ellipse from its own
 * centre, so only the top-left-origin nodes need the half-size offset that moves
 * their origin there.
 */
const applyCenterOrigin = (node: Konva.Node, width: number, height: number) => {
    const drawsFromCenter = node.getClassName() === 'Ellipse';
    node.offsetX(drawsFromCenter ? 0 : width / 2);
    node.offsetY(drawsFromCenter ? 0 : height / 2);
};

const DEFAULT_STAGE_SCALE_FACTOR = 0.15;
/** Arrow-key step without Snap, in stage pixels. */
const KEYBOARD_NUDGE = { x: 10, y: 10 };
const EDGE_SCROLL_ZONE_PX = 96;
const EDGE_SCROLL_MAX_STEP_PX = 24;

type EditorMapLayer = Extract<LayerWithEditorState, { type: 'map' }>;

/** How long a touch holds still before the slide menu opens (decision 89). */
const LONG_PRESS_MS = 550;

export function EditorSlate() {
    const readOnly = useEditorReadOnly();
    const engine = useMemo(
        () => (typeof window !== 'undefined' ? EditorEngine.getInstance() : null),
        []
    );
    const layers = useEditorStore((s) => s.layers);
    const stageLayout = useEditorStore((s) => s.stageLayout);
    const { columns, rows, screenWidth, screenHeight } = stageLayout;
    const stageSnapGrid = useEditorStore((s) => s.stageSnapGrid);
    const snapGrid = useMemo(
        () => snapGridOf(stageLayout, stageSnapGrid),
        [stageLayout, stageSnapGrid]
    );
    const snapStep = useMemo(() => snapSteps(stageLayout, snapGrid), [stageLayout, snapGrid]);
    // TODO This probably requires some attention: The Konva Stage only selects one item at a time, but we use the multi-select layer sorter here.
    const selectedLayerIds = useEditorStore((s) => s.selectedLayerIds);
    const toggleLayerSelection = useEditorStore((s) => s.toggleLayerSelection);
    const deselectAllLayers = useEditorStore((s) => s.deselectAllLayers);
    const hoveredLayerId = useEditorStore((s) => s.hoveredLayerId);
    const setHoveredLayerId = useEditorStore((s) => s.setHoveredLayerId);
    const startTextEditing = useEditorStore((s) => s.startTextEditing);
    const showGrid = useEditorStore((s) => s.showGrid);
    const isDrawing = useEditorStore((s) => s.isDrawing);
    const isSnapping = useEditorStore((s) => s.isSnapping);
    const projectId = useEditorStore((s) => s.projectId);
    const loading = useEditorStore((s) => s.loading);
    const connectionStatus = useEditorStore((s) => s.connectionStatus);
    const addLineLayer = useEditorStore((s) => s.addLineLayer);
    const strokeColor = useEditorStore((s) => s.strokeColor);
    const strokeDash = useEditorStore((s) => s.strokeDash);
    const strokeWidth = useEditorStore((s) => s.strokeWidth);
    const isErasing = useEditorStore((s) => s.isErasing);
    const placing = useEditorStore((s) => s.placing);
    const eraserWidth = useEditorStore((s) => s.eraserWidth);
    const setEraserWidth = useEditorStore((s) => s.setEraserWidth);
    const commitLineErase = useEditorStore((s) => s.commitLineErase);

    // Remount slide-scoped cursors and maps so reused layer IDs cannot retain
    // the previous slide's cursors or preview images.
    const slideScopeKey = useEditorStore((s) => `${s.projectId}/${s.commitId}/${s.activeSlideId}`);

    const [stageScaleFactor, setStageScaleFactor] = useState(DEFAULT_STAGE_SCALE_FACTOR);
    const [isPinching, setIsPinching] = useState(false);
    const [currentLine, setCurrentLine] = useState<Array<number>>([]);
    const [eraserCursor, setEraserCursor] = useState<{ x: number; y: number } | null>(null);
    const [eraserPreviewPath, setEraserPreviewPath] = useState<number[]>([]);
    const [erasedLinePreview, setErasedLinePreview] = useState<{
        numericId: number;
        linePaths: number[][];
    } | null>(null);
    const editingTextLayerId = useEditorStore((s) => s.editingTextLayerId);
    const lastX = useRef(0);
    const stageLastX = useRef(0);

    const stageSlot = useRef<HTMLDivElement>(null);
    const stageWrapper = useRef<HTMLDivElement>(null);
    const stageBox = useRef<HTMLDivElement>(null);
    const stageInstance = useRef<Konva.Stage>(null);
    const trRef = useRef<Konva.Transformer>(null);
    const hoverTrRef = useRef<Konva.Transformer>(null);
    const eraserGestureRef = useRef<LineEraseGesture | null>(null);
    const lastCenter = useRef<{ x: number; y: number } | null>(null);
    const lastDist = useRef<number | null>(null);
    const lastAngle = useRef<number | null>(null);
    const mapTouchGesture = useRef<{
        numericId: number;
        kind: MapTouchGestureKind | null;
        completed: boolean;
        startDistance: number;
        startCenterY: number;
        lastDistance: number;
        lastCenterY: number;
    } | null>(null);
    const safariMapGestureActive = useRef(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const sortedLayers = useMemo(
        () => Array.from(layers.values()).sort((a, b) => a.config.zIndex - b.config.zIndex),
        [layers]
    );
    const selectedLayerIdSet = useMemo(() => new Set(selectedLayerIds), [selectedLayerIds]);
    const singleSelectedLayer =
        selectedLayerIds.length === 1
            ? layers.get(Number.parseInt(selectedLayerIds[0], 10))
            : undefined;
    const isSingleSelectedLayerLocked = Boolean(singleSelectedLayer?.config.locked);
    const selectedLineLayer = singleSelectedLayer?.type === 'line' ? singleSelectedLayer : null;
    const isSelectedTiledRenderer =
        singleSelectedLayer?.type === 'image' &&
        Boolean(singleSelectedLayer.deepZoom || singleSelectedLayer.isUploading);
    const hoveredLayer = hoveredLayerId
        ? layers.get(Number.parseInt(hoveredLayerId, 10))
        : undefined;
    const isHoveredLayerLocked = Boolean(hoveredLayer?.config.locked);
    const hoverHintLayerId =
        hoveredLayerId &&
        hoveredLayer?.config.visible &&
        !selectedLayerIdSet.has(hoveredLayerId) &&
        !isDrawing &&
        !isErasing &&
        !isPinching
            ? hoveredLayerId
            : null;
    const selectedOutlineLayers = useMemo(
        () =>
            selectedLayerIds
                .map((id) => layers.get(Number.parseInt(id, 10)))
                .filter((layer): layer is LayerWithEditorState => Boolean(layer)),
        [layers, selectedLayerIds]
    );

    const autoScrollStageDuringDrag = useCallback((evt: Event) => {
        const slot = stageSlot.current;
        if (!slot) return;

        let clientX: number | null = null;
        let clientY: number | null = null;

        if (isTouchEvent(evt)) {
            const touch = evt.touches[0] ?? evt.changedTouches?.[0];
            if (!touch) return;
            clientX = touch.clientX;
            clientY = touch.clientY;
        } else if ('clientX' in evt && 'clientY' in evt) {
            const pointerEvt = evt as MouseEvent;
            clientX = pointerEvt.clientX;
            clientY = pointerEvt.clientY;
        }

        if (clientX === null || clientY === null) return;

        const rect = slot.getBoundingClientRect();

        const edgeStep = (distanceIntoEdge: number) =>
            Math.round(
                Math.min(
                    EDGE_SCROLL_MAX_STEP_PX,
                    (distanceIntoEdge / EDGE_SCROLL_ZONE_PX) * EDGE_SCROLL_MAX_STEP_PX
                )
            );

        let dx = 0;
        if (clientX < rect.left + EDGE_SCROLL_ZONE_PX) {
            dx = -edgeStep(rect.left + EDGE_SCROLL_ZONE_PX - clientX);
        } else if (clientX > rect.right - EDGE_SCROLL_ZONE_PX) {
            dx = edgeStep(clientX - (rect.right - EDGE_SCROLL_ZONE_PX));
        }

        let dy = 0;
        if (clientY < rect.top + EDGE_SCROLL_ZONE_PX) {
            dy = -edgeStep(rect.top + EDGE_SCROLL_ZONE_PX - clientY);
        } else if (clientY > rect.bottom - EDGE_SCROLL_ZONE_PX) {
            dy = edgeStep(clientY - (rect.bottom - EDGE_SCROLL_ZONE_PX));
        }

        if (dx !== 0) {
            const maxLeft = Math.max(0, slot.scrollWidth - slot.clientWidth);
            slot.scrollLeft = Math.max(0, Math.min(maxLeft, slot.scrollLeft + dx));
        }
        if (dy !== 0) {
            const maxTop = Math.max(0, slot.scrollHeight - slot.clientHeight);
            slot.scrollTop = Math.max(0, Math.min(maxTop, slot.scrollTop + dy));
        }
    }, []);

    const addDroppedAssetAsLayer = useCallback(
        async (asset: AssetLibraryAsset, dropPoint: { x: number; y: number }) => {
            if (!engine || typeof asset.id !== 'string') return;
            try {
                await placeAssetInEditor({
                    assetId: asset.id,
                    point: dropPoint,
                    origin: 'editor:asset_library_drop'
                });
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') return;
                toast.error(error instanceof Error ? error.message : 'Unable to add this asset');
            }
        },
        [engine]
    );

    const handleStageDragOver = useCallback(
        (e: DragEvent<HTMLDivElement>) => {
            if (readOnly) return;
            if (e.dataTransfer.types.includes(getAssetDragMimeType())) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
            }
        },
        [readOnly]
    );

    const handleStageDrop = useCallback(
        async (e: DragEvent<HTMLDivElement>) => {
            if (readOnly) return;
            const raw = e.dataTransfer.getData(getAssetDragMimeType());
            if (!raw) return;
            e.preventDefault();

            let asset: AssetLibraryAsset | null = null;
            try {
                asset = JSON.parse(raw) as AssetLibraryAsset;
            } catch {
                return;
            }
            if (!asset) return;

            const box = stageBox.current;
            if (!box) return;
            // The stage is centred in its slot when the wall fits, and scrolls when it does not.
            const rect = box.getBoundingClientRect();
            const scale = Math.max(stageScaleFactor, 0.001);
            const x = (e.clientX - rect.left) / scale;
            const y = (e.clientY - rect.top) / scale;

            await addDroppedAssetAsLayer(asset, { x, y });
        },
        [addDroppedAssetAsLayer, readOnly, stageScaleFactor]
    );

    const syncInsertionCenter = useCallback(() => {
        const slot = stageSlot.current;
        const box = stageBox.current;
        if (!slot || !box) return;
        const scale = Math.max(stageScaleFactor, 0.001);
        // The part of the stage in view: all of a wall that fits, else the scrolled window.
        const view = slot.getBoundingClientRect();
        const stage = box.getBoundingClientRect();
        const left = Math.max(view.left, stage.left);
        const top = Math.max(view.top, stage.top);
        const width = Math.max(0, Math.min(view.left + slot.clientWidth, stage.right) - left);
        const height = Math.max(0, Math.min(view.top + slot.clientHeight, stage.bottom) - top);
        const centerX = (left + width / 2 - stage.left) / scale;
        const centerY = (top + height / 2 - stage.top) / scale;
        const viewportWidth = width / scale;
        const viewportHeight = height / scale;
        const store = useEditorStore.getState();
        store.setInsertionCenter(centerX, centerY);
        store.setInsertionViewport(viewportWidth, viewportHeight);
    }, [stageScaleFactor]);

    useLayoutEffect(() => {
        const slot = stageSlot.current;
        if (!slot) return;

        const recomputeScale = () => {
            if (slot.clientHeight <= 0) return;
            const fitted = stageFitScale(
                { columns, rows, screenWidth, screenHeight },
                { width: slot.clientWidth, height: slot.clientHeight }
            );
            setStageScaleFactor((prev) => (Math.abs(prev - fitted) < 0.0005 ? prev : fitted));
        };

        recomputeScale();

        const observer = new ResizeObserver(recomputeScale);
        observer.observe(slot);

        return () => observer.disconnect();
    }, [columns, rows, screenWidth, screenHeight]);

    useEffect(() => {
        if (!engine || loading || connectionStatus !== 'connected') return;
        if (
            !Array.from(layers.values()).some(
                (layer) => layer.type === 'map' && layer.viewportScale === undefined
            )
        )
            return;

        // Older maps did not save the editor viewport used by their camera.
        // Capture the measured authoring scale once, before wall rendering, and
        // persist it with the layer. Resizing the editor must not reframe the map.
        const frameId = requestAnimationFrame(() => {
            if ((stageSlot.current?.clientHeight ?? 0) <= 0) return;
            const viewportScale = stageScaleFactor;
            const store = useEditorStore.getState();
            if (
                store.loading ||
                `${store.projectId}/${store.commitId}/${store.activeSlideId}` !== slideScopeKey
            )
                return;
            const updatedLayers = new Map(store.layers);
            const mapsToUpdate: EditorMapLayer[] = [];
            for (const layer of store.layers.values()) {
                if (layer.type !== 'map' || layer.viewportScale !== undefined) continue;
                const updatedLayer = { ...layer, viewportScale };
                updatedLayers.set(layer.numericId, updatedLayer);
                mapsToUpdate.push(updatedLayer);
            }
            if (mapsToUpdate.length === 0) return;

            useEditorStore.setState({ layers: updatedLayers });
            for (const layer of mapsToUpdate) {
                engine.sendJSON({
                    type: 'upsert_layer',
                    origin: 'editor:map_viewport',
                    layer
                });
            }
            store.markDirty();
        });
        return () => cancelAnimationFrame(frameId);
    }, [engine, loading, connectionStatus, layers, slideScopeKey, stageScaleFactor]);

    useEffect(() => {
        const slot = stageSlot.current;
        if (!slot) return;

        let rafId: number | null = null;

        const scheduleSync = () => {
            if (rafId !== null) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
                syncInsertionCenter();
                rafId = null;
            });
        };

        // New elements land in the centre of the visible stage. The slate is the only owner of that
        // point: measure it on load and slide change, on scroll, and whenever the visible area
        // changes size (window, panels, inspector), not only after the first scroll.
        scheduleSync();
        slot.addEventListener('scroll', scheduleSync, { passive: true });
        const observer = new ResizeObserver(scheduleSync);
        observer.observe(slot);

        return () => {
            slot.removeEventListener('scroll', scheduleSync);
            observer.disconnect();
            if (rafId !== null) cancelAnimationFrame(rafId);
        };
    }, [syncInsertionCenter, loading, slideScopeKey]);

    // Shadow ref — keeps binary-updated positions for the fast-path.
    // Binary updates mutate this directly (no React re-render).
    const layersRef = useRef<Map<number, LayerWithEditorState>>(new Map());
    useEffect(() => {
        layersRef.current = layers;
    }, [layers]);

    useEffect(() => {
        if (!isErasing) eraserGestureRef.current = null;
    }, [isErasing]);

    useEffect(() => {
        if (!engine) return;
        if (window.__EDITOR_RELOADING__) {
            setTimeout(() => {
                engine.sendJSON({ type: 'rehydrate_please' });
            }, 500);
            window.__EDITOR_RELOADING__ = false;
        }
    }, [engine]);

    // JSON messages are handled by the store wiring in editorStore.ts.
    // Only the binary path stays here because it directly manipulates Konva nodes.
    useEffect(() => {
        if (!engine) return;
        const unsubscribeBinary = engine.subscribeToBinary(
            (id, cx, cy, width, height, scaleX, scaleY, rotation) => {
                if (trRef.current) {
                    const stage = trRef.current.getStage();
                    const node = stage?.findOne(`#${id}`);
                    const currentSelectedIds = useEditorStore.getState().selectedLayerIds;
                    const isActivelyTransforming = trRef.current.isTransforming();

                    if (
                        node &&
                        !node.isDragging() &&
                        !isActivelyTransforming &&
                        !isPinching &&
                        !node.getAttr('imagePinching')
                    ) {
                        node.x(cx);
                        node.y(cy);
                        node.width(width);
                        node.height(height);
                        applyCenterOrigin(node, width, height);
                        node.scaleX(scaleX);
                        node.scaleY(scaleY);
                        node.rotation(rotation);
                        if (currentSelectedIds[0] === id.toString()) trRef.current.forceUpdate();
                        node.getLayer()?.batchDraw();
                    }

                    // Shadow state — so React reads accurate coords on next render
                    const shadowLayer = layersRef.current.get(id);
                    if (shadowLayer) {
                        shadowLayer.config.cx = cx;
                        shadowLayer.config.cy = cy;
                        shadowLayer.config.width = width;
                        shadowLayer.config.height = height;
                        shadowLayer.config.scaleX = scaleX;
                        shadowLayer.config.scaleY = scaleY;
                        shadowLayer.config.rotation = rotation;

                        // Text reflow must follow binary width/height updates (local + remote),
                        // so we sync store config for text layers from the fast path.
                        if (shadowLayer.type === 'text') {
                            useEditorStore.setState((s) => {
                                const current = s.layers.get(id);
                                if (!current || current.type !== 'text') return s;
                                const cfg = current.config;
                                if (
                                    cfg.cx === cx &&
                                    cfg.cy === cy &&
                                    cfg.width === width &&
                                    cfg.height === height &&
                                    cfg.scaleX === scaleX &&
                                    cfg.scaleY === scaleY &&
                                    cfg.rotation === rotation
                                ) {
                                    return s;
                                }
                                const newLayers = new Map(s.layers);
                                newLayers.set(id, {
                                    ...current,
                                    config: {
                                        ...cfg,
                                        cx,
                                        cy,
                                        width,
                                        height,
                                        scaleX,
                                        scaleY,
                                        rotation
                                    }
                                });
                                return { layers: newLayers };
                            });
                        }
                    }
                }
            }
        );

        return () => unsubscribeBinary();
    }, [engine, isPinching]);

    // ── The slide menu (decision 89) ──
    const [slideMenu, setSlideMenu] = useState<SlideMenuPlace | null>(null);
    /** Wall pixels at a client point on the stage. */
    const wallAt = useCallback(
        (clientX: number, clientY: number) => {
            const rect = stageInstance.current?.container().getBoundingClientRect();
            if (!rect) return null;
            const scale = Math.max(stageScaleFactor, 0.001);
            return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
        },
        [stageScaleFactor]
    );
    /** The context-menu key and Shift+F10 open the menu at the selection, or mid-view. */
    const openMenuAtSelection = useCallback(() => {
        const rect = stageInstance.current?.container().getBoundingClientRect();
        const view = stageSlot.current?.getBoundingClientRect();
        if (!rect || !view) return;
        syncInsertionCenter();
        const s = useEditorStore.getState();
        const wall = selectionCentre(s) ?? s.insertionCenter;
        const scale = Math.max(stageScaleFactor, 0.001);
        const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
        setSlideMenu({
            client: {
                x: clamp(rect.left + wall.x * scale, view.left, view.right),
                y: clamp(rect.top + wall.y * scale, view.top, view.bottom)
            },
            wall
        });
    }, [stageScaleFactor, syncInsertionCenter]);

    useEffect(() => {
        const pending = new Map<number, LayerWithEditorState>();
        let timer: ReturnType<typeof setTimeout> | undefined;
        function flush() {
            clearTimeout(timer);
            const group = crypto.randomUUID();
            for (const layer of pending.values()) {
                const latest = useEditorStore.getState().layers.get(layer.numericId);
                if (engine && latest?.config === layer.config)
                    broadcastKeyboardLayerTransform(engine, latest, group);
            }
            pending.clear();
        }
        function handleKeyUp(e: KeyboardEvent) {
            if (isEditorArrowKey(e.key)) flush();
        }
        const handleKeyDown = (e: KeyboardEvent) => {
            if (readOnly || isTypingTarget(e.target)) return;
            if (editingTextLayerId !== null) return;
            const store = useEditorStore.getState();
            const shortcutKey = e.key.toLowerCase();
            const isClipboardShortcut = (e.ctrlKey || e.metaKey) && !e.altKey;

            if (
                !e.defaultPrevented &&
                !e.isComposing &&
                isClipboardShortcut &&
                (shortcutKey === 'z' || shortcutKey === 'y')
            ) {
                if (
                    store.loading ||
                    !engine ||
                    document.querySelector('[role="dialog"][data-state="open"]')
                )
                    return;
                e.preventDefault();
                flush();
                if (e.repeat) return;
                engine.transformHistory(e.shiftKey || shortcutKey === 'y' ? 'redo' : 'undo');
                return;
            }
            if (
                (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) &&
                !document.querySelector('[role="dialog"], [role="menu"]')
            ) {
                e.preventDefault();
                openMenuAtSelection();
                return;
            }
            const action = e.isComposing || e.defaultPrevented ? null : actionForKey(e);
            if (action) {
                if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]'))
                    return;
                // Text selected on the page copies as text.
                const browserSelection = window.getSelection();
                if (
                    (action === 'copy' || action === 'cut') &&
                    browserSelection &&
                    !browserSelection.isCollapsed
                )
                    return;
                if (runAction(action)) e.preventDefault();
                return;
            }

            if (e.key === 'Escape' && (store.isDrawing || store.isErasing || store.placing)) {
                store.selectTool();
                return;
            }
            if (!store.selectedLayerIds.length) return;

            if (e.key === 'Escape') {
                store.deselectAllLayers();
                return;
            }
            if (!isEditorArrowKey(e.key)) return;

            if (!e.repeat) flush();
            for (const id of store.selectedLayerIds) {
                const layer = store.layers.get(Number(id));
                if (!layer || layer.config.locked) continue;
                e.preventDefault();
                const updated = applyKeyboardArrowTransform(
                    layer,
                    e.key,
                    e.shiftKey,
                    isSnapping ? snapStep : KEYBOARD_NUDGE
                );
                store.updateLayerConfig(layer.numericId, updated.config);
                pending.set(layer.numericId, updated);
            }
            clearTimeout(timer);
            timer = setTimeout(flush, 250);
        };
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        window.addEventListener('blur', flush);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
            window.removeEventListener('blur', flush);
            flush();
        };
    }, [editingTextLayerId, engine, isSnapping, openMenuAtSelection, readOnly, snapStep]);

    // ⌘V: the paste event can read the system clipboard without asking (decision 89).
    useEffect(() => {
        if (readOnly) return;
        const onPaste = (e: ClipboardEvent) => {
            if (isTypingTarget(e.target) || useEditorStore.getState().editingTextLayerId !== null)
                return;
            if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
            if (pasteInto(clipboardOfEvent(e.clipboardData))) e.preventDefault();
        };
        window.addEventListener('paste', onPaste);
        return () => window.removeEventListener('paste', onPaste);
    }, [readOnly]);

    const imagePlacementSessions = useRef(new Set<EditorPlacementSession>());
    useEffect(
        () => () => {
            for (const session of imagePlacementSessions.current) session.cancel();
            imagePlacementSessions.current.clear();
        },
        []
    );

    // Pasted images upload as chosen files do; the latest `uploadFile` sees current state.
    const uploadRef = useRef<(file: File, at?: Point) => Promise<void>>(async () => {});
    useEffect(() => registerMediaUpload((file, at) => uploadRef.current(file, at)), []);

    // ── Upload handler (stays here — complex async + file APIs) ───────────
    const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) void uploadFile(file);
    };

    /** Uploads a chosen or pasted file as media, centred on `at` or the view (decision 89). */
    const uploadFile = async (file: File, at?: Point) => {
        if (!engine) return;

        const isImage =
            file.type.startsWith('image/') ||
            /\.(png|jpe?g|gif|webp|avif|bmp|svg|tiff?)$/i.test(file.name);
        const uploadScope = {
            projectId: useEditorStore.getState().projectId,
            commitId: useEditorStore.getState().commitId,
            slideId: useEditorStore.getState().activeSlideId
        };
        let tokenResult: Awaited<ReturnType<typeof $createUploadToken>>;
        let placementSession: EditorPlacementSession | undefined;
        try {
            syncInsertionCenter();
            const centre = useEditorStore.getState().insertionCenter;
            if (at) useEditorStore.getState().setInsertionCenter(at.x, at.y);
            placementSession = createEditorPlacementSession(useEditorStore);
            useEditorStore.getState().setInsertionCenter(centre.x, centre.y);
            imagePlacementSessions.current.add(placementSession);
            tokenResult = await $createUploadToken({
                data: { projectId: placementSession.projectId }
            });
            placementSession.assertCurrent();
        } catch (error) {
            if (placementSession) {
                placementSession.dispose();
                imagePlacementSessions.current.delete(placementSession);
            }
            // A scope switch while requesting authorization must not start an upload elsewhere.
            if (!(error instanceof Error && error.name === 'AbortError'))
                toast.error(error instanceof Error ? error.message : 'Upload failed to initialize');
            return;
        }
        if (isImage && tokenResult.deferImagePlacement) {
            if (fileInputRef.current) fileInputRef.current.value = '';
            try {
                await uploadImageForPlacement(file, tokenResult.token, placementSession);
            } finally {
                imagePlacementSessions.current.delete(placementSession);
            }
            return;
        }
        placementSession.dispose();
        imagePlacementSessions.current.delete(placementSession);
        const isUploadScopeCurrent = () => {
            const state = useEditorStore.getState();
            return (
                !state.loading &&
                state.projectId === uploadScope.projectId &&
                state.commitId === uploadScope.commitId &&
                state.activeSlideId === uploadScope.slideId
            );
        };
        const localUrl = URL.createObjectURL(file);

        let mediaWidth = 800;
        let mediaHeight = 600;
        let duration = 0;
        let previewDataUrl = localUrl;

        // 1. Read dimensions and extract a poster frame locally
        if (isImage) {
            const img = new window.Image();
            const p = new Promise((resolve) => {
                img.onload = resolve;
                img.onerror = resolve;
            });
            if (!localUrl.startsWith('blob:') && !localUrl.startsWith('data:')) {
                img.crossOrigin = 'anonymous';
            }
            img.src = localUrl;
            await p;
            mediaWidth = img.width;
            mediaHeight = img.height;
        } else {
            const tempVid = document.createElement('video');
            tempVid.muted = true;
            tempVid.playsInline = true;
            const p = new Promise((resolve) => (tempVid.onloadeddata = resolve));
            if (!localUrl.startsWith('blob:') && !localUrl.startsWith('data:')) {
                tempVid.crossOrigin = 'anonymous';
            }
            tempVid.src = localUrl;
            await p;
            mediaWidth = tempVid.videoWidth;
            mediaHeight = tempVid.videoHeight;
            duration = tempVid.duration;

            tempVid.currentTime = Math.min(0.5, duration / 2);
            await new Promise((resolve) => {
                tempVid.onseeked = () => {
                    requestAnimationFrame(() => requestAnimationFrame(resolve));
                };
            });

            const canvas = document.createElement('canvas');
            canvas.width = mediaWidth;
            canvas.height = mediaHeight;
            canvas.getContext('2d')?.drawImage(tempVid, 0, 0, mediaWidth, mediaHeight);
            previewDataUrl = canvas.toDataURL('image/jpeg', 0.8);

            tempVid.removeAttribute('src');
            tempVid.load();
        }

        if (!isUploadScopeCurrent()) {
            URL.revokeObjectURL(localUrl);
            return;
        }
        const store = useEditorStore.getState();
        const numericId = store.allocateId();
        const zIndex = store.allocateZIndex();
        const { x: insertionX, y: insertionY } = at ?? store.insertionCenter;
        const fitted = fitSizeToViewport(
            mediaWidth,
            mediaHeight,
            store.insertionViewport.width,
            store.insertionViewport.height
        );

        const positions = {
            cx: insertionX,
            cy: insertionY,
            width: fitted.width,
            height: fitted.height,
            rotation: 0,
            scaleX: 1,
            scaleY: 1
        };

        const config: Layer['config'] = { ...positions, zIndex, visible: true };

        const defaultPlayback: Extract<Layer, { type: 'video' }>['playback'] = {
            status: 'paused',
            anchorMediaTime: 0,
            anchorServerTime: engine.getServerTime()
        };

        // 2. OPTIMISTIC UPDATE — mount immediately

        const layerName = makeUniqueMediaLayerName(file.name, store.layers.values());

        const optimisticLayer = {
            numericId,
            type: isImage ? 'image' : 'video',
            name: layerName,
            url: previewDataUrl,
            playback: defaultPlayback,
            config,
            isUploading: true,
            progress: 0,
            rvfcActive: false,
            duration,
            loop: true
        } as LayerWithEditorState;

        store.upsertLayer(optimisticLayer);
        store.toggleLayerSelection(numericId.toString(), false, false);

        // 3. Background tus upload with metadata for server-side post-processing
        const ext = file.name.slice(file.name.lastIndexOf('.')).toLowerCase();
        const currentProjectId = useEditorStore.getState().projectId;
        if (!currentProjectId) {
            useEditorStore.getState().removeLayer(numericId);
            toast.error('Upload failed: project context is missing');
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
        }

        const uploadToken = tokenResult.token;
        scrubInsecureTusResumeEntries();

        const uppy = new Uppy().use(Tus, {
            endpoint: '/api/uploads/',
            chunkSize: 5 * 1024 * 1024,
            // Avoid reusing stale absolute upload URLs from previous sessions
            // (e.g. cached http:// links after moving behind HTTPS).
            storeFingerprintForResuming: false,
            removeFingerprintOnSuccess: true
        });
        enableUploadRecovery(uppy);

        try {
            uppy.addFile({
                name: file.name,
                type: file.type,
                data: file,
                meta: {
                    numericId: numericId.toString(),
                    duration: duration.toString(),
                    projectId: currentProjectId,
                    uploadToken
                }
            });
        } catch (err) {
            console.error('Upload add-file failure', err);
            useEditorStore.getState().removeLayer(numericId);
            uppy.destroy();
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
        }

        const currentDraft = () => {
            if (!isUploadScopeCurrent()) return false;
            const layer = useEditorStore.getState().layers.get(numericId);
            return (
                (layer?.type === 'video' || layer?.type === 'image') &&
                layer.isUploading &&
                layer.url === previewDataUrl
            );
        };
        uppy.on('upload-progress', (_, progress) => {
            if (!progress.bytesTotal || !currentDraft()) return;
            useEditorStore
                .getState()
                .updateProgress(
                    numericId,
                    Math.floor((100 * progress.bytesUploaded) / progress.bytesTotal)
                );
        });
        uppy.on('upload-success', async (_file, response) => {
            // Derive asset URL from the tus upload ID
            const uploadId = response.uploadURL?.split('/').pop() ?? '';
            const assetFilename = isImage ? `${uploadId}${ext}` : `${uploadId}.mp4`;
            const assetUrl = `${window.location.origin}/api/assets/${assetFilename}`;
            const stillImageFilename = isImage ? undefined : `${uploadId}.jpg`;

            const receipt = (response.body as { xhr?: XMLHttpRequest } | undefined)?.xhr;
            if (
                !(receipt instanceof XMLHttpRequest) ||
                receipt.getResponseHeader('X-Vizzy-Media-State') !== 'ready'
            ) {
                const controller = new AbortController();
                try {
                    if (currentDraft()) useEditorStore.getState().updateProgress(numericId, 100);
                    await waitForMediaReady({
                        signal: controller.signal,
                        read: async () => {
                            if (!currentDraft()) controller.abort();
                            controller.signal.throwIfAborted();
                            return (await readAvailableAssets(currentProjectId)).find(
                                (asset) => asset.url === assetFilename
                            );
                        },
                        onUpdate: (asset) => {
                            if (currentDraft() && asset.mediaProgress != null)
                                useEditorStore
                                    .getState()
                                    .updateProgress(numericId, 100, asset.mediaProgress);
                        }
                    });
                } catch (error) {
                    if (currentDraft()) {
                        useEditorStore.getState().removeLayer(numericId);
                        toast.error(
                            error instanceof Error && error.name !== 'TimeoutError'
                                ? error.message
                                : 'Still processing. Check Media.'
                        );
                    }
                    URL.revokeObjectURL(localUrl);
                    uppy.destroy();
                    return;
                }
            }

            // Grab freshest config from shadow state (user may have moved the preview)
            const freshestLayer = isUploadScopeCurrent()
                ? useEditorStore.getState().layers.get(numericId)
                : undefined;
            if (
                !freshestLayer ||
                (freshestLayer.type !== 'image' && freshestLayer.type !== 'video') ||
                !freshestLayer.isUploading ||
                freshestLayer.url !== previewDataUrl
            ) {
                URL.revokeObjectURL(localUrl);
                uppy.destroy();
                return;
            }

            // 4. Lock it in with preserved transformations
            const finalizedLayer = {
                ...freshestLayer,
                url: assetUrl,
                isUploading: false,
                ...(stillImageFilename ? { stillImage: stillImageFilename } : {})
            };

            useEditorStore.getState().upsertLayer(finalizedLayer);
            engine.setPlayback(numericId, defaultPlayback);

            // First time this layer reaches the server, so it goes through the
            // acknowledged path and a failed write surfaces to the user.
            const media = {
                numericId,
                name: layerName,
                url: assetUrl,
                config: freshestLayer.config
            };
            engine.createLayer(
                'editor:handle_upload',
                finalizedLayer.type === 'video'
                    ? {
                          ...media,
                          type: 'video',
                          playback: defaultPlayback,
                          duration: Number.isFinite(duration) ? duration : 0,
                          loop: finalizedLayer.loop,
                          rvfcActive: false,
                          stillImage: stillImageFilename
                      }
                    : { ...media, type: 'image' }
            );
            // Without this the project never looks dirty after an upload, so the
            // manual save shortcut silently does nothing.
            useEditorStore.getState().markDirty();
            URL.revokeObjectURL(localUrl);

            // Asset record is created server-side in onUploadFinish
            uppy.destroy();
        });

        let failed = false;
        const failUpload = (err: unknown) => {
            if (failed) return;
            failed = true;
            console.error('Upload failure', err);
            const current = useEditorStore.getState().layers.get(numericId);
            if (
                isUploadScopeCurrent() &&
                current &&
                (current.type === 'image' || current.type === 'video') &&
                current.url === previewDataUrl &&
                current.isUploading
            )
                useEditorStore.getState().removeLayer(numericId);
            URL.revokeObjectURL(localUrl);
            toast.error(err instanceof Error ? err.message : 'Upload failed');
            uppy.destroy();
        };
        uppy.on('error', failUpload);
        uppy.on('upload-error', (_, error) => failUpload(error));

        uppy.upload();
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleTransform = (
        e: Pick<KonvaEventObject<Event>, 'target' | 'evt'>,
        numericId: number
    ) => {
        // Konva mutes stage pointermove while dragging or transforming, so this
        // is the only place presence keeps flowing during a manipulation.
        broadcastPointerPosition();

        const node = e.target as Konva.Shape;
        const layer = useEditorStore.getState().layers.get(numericId);
        if (!node || !layer) return;
        if (layer.config.locked) {
            if (node.isDragging()) node.stopDrag();
            return;
        }

        const isTransformerActive = trRef.current?.isTransforming() ?? false;
        if (node.isDragging() || isTransformerActive) {
            autoScrollStageDuringDrag(e.evt);
        }
        if (node.isDragging()) moveDragCompanions(node, layer);

        const activeAnchor = trRef.current?.getActiveAnchor() ?? null;
        node.setAttr('lastActiveAnchor', activeAnchor);

        if (layer.type === 'text') {
            const textAnchor = activeAnchor ?? '';
            const isHorizontalEdge = textAnchor === 'middle-left' || textAnchor === 'middle-right';
            const isVerticalEdge = textAnchor === 'top-center' || textAnchor === 'bottom-center';
            const isCorner = Boolean(textAnchor) && !isHorizontalEdge && !isVerticalEdge;
            // Corners resize the box and reflow like the edge handles; holding Alt
            // opts into scaling the glyphs instead. Read per-event so the mode
            // follows the key being pressed or released mid-drag.
            const scaleRequested = isCorner && Boolean((e.evt as MouseEvent | undefined)?.altKey);
            const mode: 'reflow' | 'corner' = scaleRequested ? 'corner' : 'reflow';
            node.setAttr('textTransformMode', mode);
            // A corner reflow drives both axes; edge handles stay single-axis.
            const reflowWidth = isHorizontalEdge || (isCorner && !scaleRequested);
            const reflowHeight = isVerticalEdge || (isCorner && !scaleRequested);

            if (mode === 'reflow') {
                const oldAbsTransform = node.getAbsoluteTransform().copy();
                const originWorld = oldAbsTransform.point({ x: 0, y: 0 });
                const oldScaleX = layer.config.scaleX || 1;
                const oldScaleY = layer.config.scaleY || 1;
                let nextWidth = node.width();
                let nextHeight = node.height();

                if (reflowWidth) {
                    const effectiveScaleX = node.scaleX();
                    nextWidth = Math.max(
                        MIN_LAYER_DIMENSION,
                        (node.width() * effectiveScaleX) / oldScaleX
                    );
                }
                if (reflowHeight) {
                    const effectiveScaleY = node.scaleY();
                    nextHeight = Math.max(
                        MIN_LAYER_DIMENSION,
                        (node.height() * effectiveScaleY) / oldScaleY
                    );
                }

                node.width(nextWidth);
                node.height(nextHeight);
                node.offsetX(nextWidth / 2);
                node.offsetY(nextHeight / 2);
                node.scaleX(oldScaleX);
                node.scaleY(oldScaleY);

                const newAbsTransform = node.getAbsoluteTransform().copy();
                const newOriginWorld = newAbsTransform.point({ x: 0, y: 0 });
                const dx = originWorld.x - newOriginWorld.x;
                const dy = originWorld.y - newOriginWorld.y;
                const parent = node.getParent();
                if (parent) {
                    const parentTransform = parent.getAbsoluteTransform().copy();
                    parentTransform.invert();
                    const localDelta = parentTransform.point({ x: dx, y: dy });
                    node.position({ x: node.x() + localDelta.x, y: node.y() + localDelta.y });
                }

                // The mirror below moves the stored config to the live position on
                // every frame, which leaves `handleTransformEnd` with nothing to
                // compare against — it would read the drag as a no-op and never
                // persist it. Keep the pre-drag geometry for it to diff against.
                if (!node.getAttr('preTransformConfig')) {
                    node.setAttr('preTransformConfig', layer.config);
                }

                // TODO See if this can be further optimised so that we can propagate to the other editors too
                // It is s goo compromise for now
                // Immediate local mirror update for live reflow while dragging.
                // We still broadcast binary updates so all peers stay in sync.
                const mirroredConfig: Layer['config'] = {
                    ...layer.config,
                    cx: Math.round(node.x()),
                    cy: Math.round(node.y()),
                    width: Math.max(MIN_LAYER_DIMENSION, Math.round(node.width())),
                    height: Math.max(MIN_LAYER_DIMENSION, Math.round(node.height())),
                    scaleX: oldScaleX,
                    scaleY: oldScaleY,
                    rotation: Math.round(node.rotation())
                };
                layer.config = mirroredConfig;
                useEditorStore.setState((s) => {
                    const current = s.layers.get(numericId);
                    if (!current || current.type !== 'text') return s;
                    const newLayers = new Map(s.layers);
                    newLayers.set(numericId, { ...current, config: mirroredConfig });
                    return { layers: newLayers };
                });
            }

            node.getLayer()?.batchDraw();
        }

        // Scale baking for image/map layers
        if (
            layer.type === 'image' ||
            layer.type === 'map' ||
            layer.type === 'shape' ||
            layer.type === 'web'
        ) {
            const scaleX = node.scaleX();
            const scaleY = node.scaleY();

            const oldAbsTransform = node.getAbsoluteTransform().copy();
            const originWorld = oldAbsTransform.point({ x: 0, y: 0 });

            const newWidth = node.width() * scaleX;
            const newHeight = node.height() * scaleY;
            node.width(newWidth);
            node.height(newHeight);
            node.scale({ x: 1, y: 1 });
            applyCenterOrigin(node, newWidth, newHeight);

            const newAbsTransform = node.getAbsoluteTransform().copy();
            const newOriginWorld = newAbsTransform.point({ x: 0, y: 0 });

            const dx = originWorld.x - newOriginWorld.x;
            const dy = originWorld.y - newOriginWorld.y;

            const parent = node.getParent();
            if (parent) {
                const parentTransform = parent.getAbsoluteTransform().copy();
                parentTransform.invert();
                const localDelta = parentTransform.point({ x: dx, y: dy });
                node.position({ x: node.x() + localDelta.x, y: node.y() + localDelta.y });
            } else {
                node.position({ x: node.x(), y: node.y() });
            }
        }

        if (layer.type === 'map') {
            // MapWrapper is DOM, so drag/resize needs React state updates while Konva moves.
            // Keep the original geometry before mirroring it. Otherwise transform
            // end compares the final node against this same live config and skips
            // the upsert that makes the change persist beyond the binary preview.
            if (!node.getAttr('preTransformConfig')) {
                node.setAttr('preTransformConfig', { ...layer.config });
            }
            const mirroredConfig: Layer['config'] = {
                ...layer.config,
                cx: Math.round(node.x()),
                cy: Math.round(node.y()),
                width: Math.max(MIN_LAYER_DIMENSION, Math.round(node.width())),
                height: Math.max(MIN_LAYER_DIMENSION, Math.round(node.height())),
                scaleX: Math.round(node.scaleX() * 1000) / 1000,
                scaleY: Math.round(node.scaleY() * 1000) / 1000,
                rotation: Math.round(node.rotation())
            };
            layer.config = mirroredConfig;
            useEditorStore.setState((s) => {
                const current = s.layers.get(numericId);
                if (!current || current.type !== 'map') return s;
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, { ...current, config: mirroredConfig });
                return { layers: newLayers };
            });
        }

        // Async preview/tile handoff must see an in-progress gesture too, before
        // dragend/transformend commits it through the normal store path.
        if (layer.isUploading) {
            layer.config = {
                ...layer.config,
                cx: node.x(),
                cy: node.y(),
                width: node.width(),
                height: node.height(),
                scaleX: node.scaleX(),
                scaleY: node.scaleY(),
                rotation: node.rotation()
            };
        }
        // A drawn line is its points: walls take it at release, when the points are rewritten.
        if (layer.type === 'line') return;
        engine?.broadcastBinaryMove(
            numericId,
            Math.round(node.x()),
            Math.round(node.y()),
            Math.round(node.width()),
            Math.round(node.height()),
            Math.round(node.scaleX() * 1000) / 1000,
            Math.round(node.scaleY() * 1000) / 1000,
            Math.round(node.rotation())
        );
    };

    const gesture = useRef<string | undefined>(undefined);

    // The selection's name tag steps aside, and the snap grid shows (decision 87), while
    // something is dragged or resized.
    const [manipulating, setManipulating] = useState(false);
    useEffect(() => {
        const stage = stageInstance.current;
        if (!stage) return;
        const start = () => setManipulating(true);
        const end = () => setManipulating(false);
        stage.on('dragstart.tag transformstart.tag', start);
        stage.on('dragend.tag transformend.tag', end);
        return () => {
            stage.off('.tag');
        };
    }, [loading]);

    // Dragging one selected layer carries every other selected, unlocked layer by the same delta,
    // live, as one gesture (one undo step). Konva moves only the dragged node; the companions'
    // nodes follow here and are committed with it at release.
    const groupDrag = useRef<{
        leader: number;
        start: { x: number; y: number };
        origin: LayerWithEditorState;
        companions: LayerWithEditorState[];
    } | null>(null);
    const nodeOf = useCallback(
        (numericId: number) =>
            stageInstance.current?.findOne<Konva.Node>('#' + numericId) ?? undefined,
        []
    );
    const moveDragCompanions = (node: Konva.Node, layer: LayerWithEditorState) => {
        if (groupDrag.current?.leader !== layer.numericId) {
            const store = useEditorStore.getState();
            // A line's node sits at the origin; other layers' nodes sit at their centre.
            groupDrag.current = {
                leader: layer.numericId,
                start:
                    layer.type === 'line'
                        ? { x: 0, y: 0 }
                        : { x: layer.config.cx, y: layer.config.cy },
                // A copy: text and map drags mirror geometry onto the stored layer object.
                origin: { ...layer, config: { ...layer.config } },
                companions: dragCompanions(store.selectedLayerIds, store.layers, layer.numericId)
            };
        }
        const { start, companions } = groupDrag.current;
        if (!companions.length) return;
        const dx = Math.round(node.x() - start.x);
        const dy = Math.round(node.y() - start.y);
        // The selection outlines follow too, from where each layer started.
        const stage = stageInstance.current;
        for (const { numericId, config } of [groupDrag.current.origin, ...companions]) {
            stage
                ?.findOne<Konva.Node>('#selbox_' + numericId)
                ?.position({ x: config.cx + dx, y: config.cy + dy });
        }
        const maps: LayerWithEditorState[] = [];
        for (const companion of companions) {
            const follower = nodeOf(companion.numericId);
            if (companion.type === 'line') {
                follower?.position({ x: dx, y: dy });
                continue;
            }
            const moved = translateLayer(companion, dx, dy);
            follower?.position({ x: moved.config.cx, y: moved.config.cy });
            if (companion.type === 'map') maps.push(moved);
            const { config } = moved;
            engine?.broadcastBinaryMove(
                companion.numericId,
                config.cx,
                config.cy,
                config.width,
                config.height,
                config.scaleX,
                config.scaleY,
                config.rotation
            );
        }
        // Maps are drawn in the DOM from the store, so they follow through it.
        if (maps.length)
            useEditorStore.setState((s) => {
                const next = new Map(s.layers);
                for (const map of maps) next.set(map.numericId, map);
                return { layers: next };
            });
        node.getLayer()?.batchDraw();
    };
    /** Commits the companions at the leader's final delta, after its snapping, in its gesture. */
    const commitDragCompanions = useCallback(
        (leader: number, dx: number, dy: number) => {
            const drag = groupDrag.current;
            groupDrag.current = null;
            if (!engine || drag?.leader !== leader || !drag.companions.length) return;
            const store = useEditorStore.getState();
            const moved: LayerWithEditorState[] = [];
            for (const companion of drag.companions) {
                if (companion.type === 'line')
                    nodeOf(companion.numericId)?.position({ x: 0, y: 0 });
                const current = store.layers.get(companion.numericId);
                if (!current || current.config.locked) continue;
                // From the pre-drag centre: a map companion's store copy followed the drag.
                const { cx, cy } = companion.config;
                const origin =
                    current.type === 'line'
                        ? current
                        : { ...current, config: { ...current.config, cx, cy } };
                moved.push(translateLayer(origin, dx, dy));
            }
            if (!moved.length) return;
            useEditorStore.setState((s) => {
                const next = new Map(s.layers);
                for (const layer of moved) next.set(layer.numericId, layer);
                return { layers: next };
            });
            for (const layer of moved) {
                if (layer.type !== 'line') {
                    const { config } = layer;
                    engine.broadcastBinaryMove(
                        layer.numericId,
                        config.cx,
                        config.cy,
                        config.width,
                        config.height,
                        config.scaleX,
                        config.scaleY,
                        config.rotation
                    );
                }
                engine.sendJSON({
                    type: 'upsert_layer',
                    origin: 'editor:group_drag',
                    gesture: gesture.current,
                    layer
                });
            }
            store.markDirty();
        },
        [engine, nodeOf]
    );
    const handleTransformEnd = useCallback(
        (e: Pick<KonvaEventObject<Event>, 'target' | 'type'>, numericId: number) => {
            if (!engine) return;
            const node = e.target as Konva.Shape;
            const endInteraction = () => {
                node.setAttr('textTransformMode', undefined);
                node.setAttr('lastActiveAnchor', undefined);
                node.setAttr('preTransformConfig', undefined);
            };

            // Read the store at the event boundary: an async source handoff may
            // have replaced the layer since React last refreshed layersRef.
            const layerToUpdate = useEditorStore.getState().layers.get(numericId);
            if (!layerToUpdate) {
                endInteraction();
                return;
            }
            if (layerToUpdate.config.locked) {
                groupDrag.current = null;
                endInteraction();
                return;
            }
            if (layerToUpdate.type === 'line') {
                // Bake the drag or the Transformer's move, scale and rotation into the points.
                const transform = node.getTransform().copy();
                const [dx, dy] = [node.x(), node.y()];
                node.position({ x: 0, y: 0 });
                node.scale({ x: 1, y: 1 });
                node.rotation(0);
                endInteraction();
                const updated = transformLinePoints(layerToUpdate, (p) => transform.point(p));
                if (updated === layerToUpdate || updated.config === layerToUpdate.config) {
                    groupDrag.current = null;
                    return;
                }
                useEditorStore.getState().upsertLayer(updated);
                engine.sendJSON({
                    type: 'upsert_layer',
                    origin: 'editor:handle_transform_end',
                    gesture: gesture.current,
                    layer: updated
                });
                useEditorStore.getState().markDirty();
                commitDragCompanions(numericId, dx, dy);
                return;
            }
            const textMode = node.getAttr('textTransformMode') as 'reflow' | 'corner' | undefined;

            if (isSnapping) {
                const rotation = normalizeRotationToQuadrant(node.rotation());

                // Drag end: snap a stable visual reference (top-left of AABB) to the grid.
                if (e.type === 'dragend') {
                    const left = node.x() - node.width() / 2;
                    const top = node.y() - node.height() / 2;
                    const snappedLeft = snapToGrid(left, snapStep.x);
                    const snappedTop = snapToGrid(top, snapStep.y);
                    node.position({
                        x: snappedLeft + node.width() / 2,
                        y: snappedTop + node.height() / 2
                    });
                }

                // Transform end: snap only moved edges and keep pinned edges/corner stable.
                if (e.type === 'transformend' && isCardinalRotation(rotation)) {
                    const anchor = node.getAttr('lastActiveAnchor') as string | null;
                    const left = node.x() - node.width() / 2;
                    const right = node.x() + node.width() / 2;
                    const top = node.y() - node.height() / 2;
                    const bottom = node.y() + node.height() / 2;

                    let nextLeft = left;
                    let nextRight = right;
                    let nextTop = top;
                    let nextBottom = bottom;

                    if (anchor?.includes('left')) {
                        // Moving the left edge -> keep right edge pinned
                        nextLeft = snapToGrid(left, snapStep.x);
                    } else if (anchor?.includes('right')) {
                        // Moving the right edge -> keep left edge pinned
                        nextRight = snapToGrid(right, snapStep.x);
                    } else {
                        // No horizontal handle (e.g. top-center/bottom-center): snap by position
                        const snappedLeft = snapToGrid(left, snapStep.x);
                        const deltaX = snappedLeft - left;
                        nextLeft += deltaX;
                        nextRight += deltaX;
                    }

                    if (anchor?.includes('top')) {
                        // Moving the top edge -> keep bottom edge pinned
                        nextTop = snapToGrid(top, snapStep.y);
                    } else if (anchor?.includes('bottom')) {
                        // Moving the bottom edge -> keep top edge pinned
                        nextBottom = snapToGrid(bottom, snapStep.y);
                    } else {
                        // No vertical handle (e.g. middle-left/middle-right): snap by position
                        const snappedTop = snapToGrid(top, snapStep.y);
                        const deltaY = snappedTop - top;
                        nextTop += deltaY;
                        nextBottom += deltaY;
                    }

                    const nextWidth = Math.max(MIN_LAYER_DIMENSION, nextRight - nextLeft);
                    const nextHeight = Math.max(MIN_LAYER_DIMENSION, nextBottom - nextTop);

                    node.width(nextWidth);
                    node.height(nextHeight);
                    applyCenterOrigin(node, nextWidth, nextHeight);
                    node.position({
                        x: nextLeft + nextWidth / 2,
                        y: nextTop + nextHeight / 2
                    });
                }
                node.getLayer()?.batchDraw();
            }

            const updatedConfig: Layer['config'] = {
                ...layerToUpdate.config,
                cx: Math.round(node.x()),
                cy: Math.round(node.y()),
                width: Math.round(node.width()),
                height: Math.round(node.height()),
                scaleX:
                    layerToUpdate.type === 'text' && textMode === 'reflow'
                        ? layerToUpdate.config.scaleX
                        : Math.round(node.scaleX() * 1000) / 1000,
                scaleY:
                    layerToUpdate.type === 'text' && textMode === 'reflow'
                        ? layerToUpdate.config.scaleY
                        : Math.round(node.scaleY() * 1000) / 1000,
                rotation: Math.round(node.rotation())
            };

            if (layerToUpdate.type === 'text' && textMode === 'reflow') {
                node.scaleX(updatedConfig.scaleX);
                node.scaleY(updatedConfig.scaleY);
            }

            // Text reflow and map transforms mirror the live geometry onto the stored
            // config, so that copy is no baseline; fall back to it only when no
            // mirror ran, where it is still the pre-interaction geometry.
            const prevConfig =
                (node.getAttr('preTransformConfig') as Layer['config'] | undefined) ??
                layerToUpdate.config;
            const configChanged =
                prevConfig.cx !== updatedConfig.cx ||
                prevConfig.cy !== updatedConfig.cy ||
                prevConfig.width !== updatedConfig.width ||
                prevConfig.height !== updatedConfig.height ||
                prevConfig.scaleX !== updatedConfig.scaleX ||
                prevConfig.scaleY !== updatedConfig.scaleY ||
                prevConfig.rotation !== updatedConfig.rotation;
            if (!configChanged) {
                groupDrag.current = null;
                endInteraction();
                return;
            }

            // Always broadcast the final authoritative transform after local snapping/baking.
            // This prevents walls from remaining on the last pre-snap binary frame.
            engine.broadcastBinaryMove(
                numericId,
                updatedConfig.cx,
                updatedConfig.cy,
                updatedConfig.width,
                updatedConfig.height,
                updatedConfig.scaleX,
                updatedConfig.scaleY,
                updatedConfig.rotation
            );

            // Shadow mutation for binary fast-path
            layerToUpdate.config = updatedConfig;
            endInteraction();

            const store = useEditorStore.getState();
            store.updateLayerConfig(numericId, updatedConfig);

            // A map gesture can update the camera before this dragend runs. Send
            // the freshly merged store layer so geometry cannot rewind its view.
            const updatedLayer = useEditorStore.getState().layers.get(numericId);
            engine.sendJSON({
                type: 'upsert_layer',
                origin: 'editor:handle_transform_end',
                gesture: gesture.current,
                layer: updatedLayer ?? { ...layerToUpdate, config: updatedConfig }
            });
            // The companions take the dragged layer's delta after its snapping.
            const start = groupDrag.current?.start;
            if (e.type === 'dragend' && start)
                commitDragCompanions(
                    numericId,
                    updatedConfig.cx - start.x,
                    updatedConfig.cy - start.y
                );
            else groupDrag.current = null;
        },
        [engine, isSnapping, snapStep, commitDragCompanions]
    );

    useImagePinch({
        surfaceRef: stageSlot,
        stageRef: stageInstance,
        transformerRef: trRef,
        engine,
        onActive: setIsPinching,
        onCommit: (node, numericId) =>
            handleTransformEnd({ target: node, type: 'pinchend' }, numericId)
    });

    const flushNodeState = (idToFlush: string) => {
        if (!trRef.current) return;
        const layer = useEditorStore.getState().layers.get(Number.parseInt(idToFlush, 10));
        // Lines draw from absolute points, while locked layers cannot have pending
        // transforms. Neither should be flushed back into stored geometry.
        if (layer?.type === 'line' || layer?.config.locked) return;
        const stage = trRef.current.getStage();
        const node = stage?.findOne<Konva.Shape>(`#${idToFlush}`);
        if (node)
            handleTransformEnd(
                { target: node, type: 'transformend' } as Pick<
                    KonvaEventObject<Event>,
                    'target' | 'type'
                >,
                parseInt(idToFlush)
            );
    };

    // Composite layers (video) put the layer id on a wrapping Group, so the event
    // target is an inner node with no id of its own. Walk up to the nearest
    // ancestor that maps to a layer.
    const resolveLayerIdFromTarget = (target: Konva.Node) => {
        let node: Konva.Node | null = target;
        while (node && node !== node.getStage()) {
            const id = node.id();
            if (id && layers.has(parseInt(id))) return id;
            node = node.getParent();
        }
        return null;
    };

    /**
     * Right-click or long-press on the stage: select the layer under the pointer if it is not
     * selected already (none on empty stage), then open the slide menu there (decision 89).
     */
    const openSlideMenu = (clientX: number, clientY: number) => {
        const stage = stageInstance.current;
        const wall = wallAt(clientX, clientY);
        if (!stage || !wall) return;
        const rect = stage.container().getBoundingClientRect();
        const hit = stage.getIntersection({ x: clientX - rect.left, y: clientY - rect.top });
        const id = hit ? resolveLayerIdFromTarget(hit) : null;
        const current = useEditorStore.getState().selectedLayerIds;
        if (id ? !current.includes(id) : current.length) {
            if (current.length) flushNodeState(current[0]);
            if (id) toggleLayerSelection(id, false, false);
            else deselectAllLayers();
        }
        setSlideMenu({ client: { x: clientX, y: clientY }, wall });
    };
    const longPress = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(
        null
    );
    const cancelLongPress = () => {
        if (longPress.current) clearTimeout(longPress.current.timer);
        longPress.current = null;
    };

    const mapLocalPointAtClient = useCallback(
        (numericId: number, clientX: number, clientY: number) => {
            const stage = stageInstance.current;
            const node = stage?.findOne<Konva.Image>(`#${numericId}`);
            if (!stage || !node) return null;
            const rect = stage.container().getBoundingClientRect();
            const point = node
                .getAbsoluteTransform()
                .copy()
                .invert()
                .point({
                    x: clientX - rect.left,
                    y: clientY - rect.top
                });
            return { point, width: node.width(), height: node.height() };
        },
        []
    );

    const selectedMapAtPoint = useCallback(
        (clientX: number, clientY: number) => {
            const store = useEditorStore.getState();
            if (store.isDrawing || store.selectedLayerIds.length !== 1) return null;
            const numericId = Number.parseInt(store.selectedLayerIds[0], 10);
            const layer = store.layers.get(numericId);
            if (layer?.type !== 'map' || layer.config.locked || !layer.config.visible) return null;
            const hit = mapLocalPointAtClient(numericId, clientX, clientY);
            if (!hit) return null;
            return hit.point.x >= 0 &&
                hit.point.x <= hit.width &&
                hit.point.y >= 0 &&
                hit.point.y <= hit.height
                ? numericId
                : null;
        },
        [mapLocalPointAtClient]
    );

    const updateMapViewByGesture = useCallback(
        (
            numericId: number,
            zoomDelta: number,
            pitchDelta: number,
            anchor?: { clientX: number; clientY: number }
        ) => {
            if (!zoomDelta && !pitchDelta) return;
            const store = useEditorStore.getState();
            const layer = store.layers.get(numericId);
            if (layer?.type !== 'map' || layer.config.locked) return;
            const view = clampMapView(layer.view.zoom + zoomDelta, layer.view.pitch + pitchDelta);
            if (anchor && view.zoom !== layer.view.zoom) {
                const previewKey = `${store.projectId}/${store.commitId}/${store.activeSlideId}/${numericId}`;
                const map = getMapPreviewMap(previewKey);
                const local = mapLocalPointAtClient(numericId, anchor.clientX, anchor.clientY);
                const center =
                    map && local
                        ? mapZoomCenterAtLocalPoint(map, layer.view, view.zoom, local.point, local)
                        : null;
                if (center) {
                    store.updateMapView(numericId, { ...view, ...center });
                    return;
                }
            }
            store.updateMapView(numericId, view);
        },
        [mapLocalPointAtClient]
    );
    const processEraserBatch = (gesture: LineEraseGesture, path: number[]) => {
        if (gesture.result.status === 'failed') return;

        const nextResult = eraseLinePaths(gesture.result.paths, path, gesture.radius);
        if (nextResult.status === 'changed') {
            setErasedLinePreview({
                numericId: gesture.numericId,
                linePaths: nextResult.paths
            });
        }
        if (nextResult.status !== 'unchanged' || gesture.result.status !== 'changed') {
            gesture.result = nextResult;
        }
    };

    const handleStageInteractionStart = (e: KonvaEventObject<TouchEvent | MouseEvent>) => {
        gesture.current = crypto.randomUUID();
        if (isTouchEvent(e.evt) || (e.evt instanceof MouseEvent && e.evt.button === 0)) {
            setHoveredLayerId(null);
        }
        const currentSelectedIds = useEditorStore.getState().selectedLayerIds;
        const currentSelectedLayer = currentSelectedIds[0]
            ? useEditorStore.getState().layers.get(Number.parseInt(currentSelectedIds[0], 10))
            : undefined;
        const isTwoFingerTouch = isTouchEvent(e.evt) && e.evt.touches?.length === 2;
        if (placing) {
            // An armed insert tool places its element where the slide was pressed, selected.
            const primary =
                (isTouchEvent(e.evt) && e.evt.touches.length === 1) ||
                (e.evt instanceof MouseEvent && e.evt.button === 0);
            const point = e.target.getStage()?.getPointerPosition();
            if (!primary || !point) return;
            const scale = Math.max(stageScaleFactor, 0.001);
            useEditorStore.getState().selectTool();
            runAction(PLACE_ACTIONS[placing], { at: { x: point.x / scale, y: point.y / scale } });
            return;
        }
        if (isDrawing && isTwoFingerTouch) {
            setCurrentLine([]);
        }
        if (isErasing) {
            const isPrimaryPointer =
                (isTouchEvent(e.evt) && e.evt.touches.length === 1) ||
                (e.evt instanceof MouseEvent && e.evt.button === 0);
            if (!isPrimaryPointer || eraserGestureRef.current) return;

            const selectedId = currentSelectedIds[0];
            const layer = selectedId
                ? useEditorStore.getState().layers.get(Number.parseInt(selectedId, 10))
                : undefined;
            const point = e.target.getStage()?.getPointerPosition();
            if (!point || layer?.type !== 'line' || layer.config.locked) return;

            const cursor = {
                x: point.x / stageScaleFactor,
                y: point.y / stageScaleFactor
            };
            const linePaths = getLinePaths(layer);
            eraserGestureRef.current = {
                numericId: layer.numericId,
                radius: eraserWidth / 2 + layer.strokeWidth / 2,
                path: [cursor.x, cursor.y],
                didProcessBatch: false,
                result: { status: 'unchanged', paths: linePaths }
            };
            setEraserCursor(cursor);
            setEraserPreviewPath([cursor.x, cursor.y]);
            setErasedLinePreview(null);
            return;
        }
        if (
            (isTouchEvent(e.evt) && e.evt.touches?.length === 1) ||
            (e.evt instanceof MouseEvent && e.type === 'mousedown' && e.evt.button === 0)
        ) {
            const clickedOnEmpty = e.target === e.target.getStage();
            if (clickedOnEmpty && currentSelectedIds.length) {
                flushNodeState(currentSelectedIds[0]);
                deselectAllLayers();
            } else if (!clickedOnEmpty) {
                const hasModifier = e.evt.shiftKey || e.evt.ctrlKey || e.evt.metaKey;
                const targetId = resolveLayerIdFromTarget(e.target);
                const targetLayer = targetId
                    ? layers.get(Number.parseInt(targetId, 10))
                    : undefined;
                if (
                    !hasModifier &&
                    targetId &&
                    targetLayer &&
                    !currentSelectedIds.includes(targetId)
                ) {
                    if (currentSelectedIds.length) flushNodeState(currentSelectedIds[0]);
                    toggleLayerSelection(targetId, false, false);
                }
            }
            if (!isDrawing) return;
        }
        if (
            isTouchEvent(e.evt) &&
            e.evt.touches.length === 2 &&
            currentSelectedLayer?.type === 'map' &&
            !currentSelectedLayer.config.locked &&
            !trRef.current?.isTransforming()
        ) {
            const [first, second] = Array.from(e.evt.touches);
            const numericId = currentSelectedLayer.numericId;
            if (
                selectedMapAtPoint(first.clientX, first.clientY) === numericId &&
                selectedMapAtPoint(second.clientX, second.clientY) === numericId
            ) {
                // End a one-finger layer drag before the second touch takes over.
                // Konva's dragend commits that geometry through the existing handler.
                const node = stageInstance.current?.findOne<Konva.Image>(`#${numericId}`);
                if (node?.isDragging()) node.stopDrag();
                const distance = Math.hypot(
                    second.clientX - first.clientX,
                    second.clientY - first.clientY
                );
                const centerY = (first.clientY + second.clientY) / 2;
                mapTouchGesture.current = {
                    numericId,
                    kind: null,
                    completed: false,
                    startDistance: distance,
                    startCenterY: centerY,
                    lastDistance: distance,
                    lastCenterY: centerY
                };
                setIsPinching(true);
                return;
            }
        }
        if (
            isTouchEvent(e.evt) &&
            e.evt.touches?.length === 2 &&
            currentSelectedIds.length > 0 &&
            currentSelectedLayer?.type !== 'image' &&
            !currentSelectedLayer?.config.locked
        ) {
            flushNodeState(currentSelectedIds[0]);
            setIsPinching(true);
            const stage = trRef.current?.getStage();
            if (!stage) return;
            const t1 = e.evt.touches[0];
            const t2 = e.evt.touches[1];
            const p1 = touchToStagePoint(stage, t1);
            const p2 = touchToStagePoint(stage, t2);
            lastDist.current = getDistance(p1, p2);
            lastAngle.current = getAngle(p1, p2);
            lastCenter.current = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
            return;
        }
        if (isTouchEvent(e.evt) && e.evt.touches?.length === 2) {
            lastX.current = e.evt.touches[0].clientX;
            if (stageSlot.current) {
                stageLastX.current = stageSlot.current.scrollLeft;
            }
            return;
        }
    };

    // Presence is stage-only: pointer motion elsewhere in the UI is not shared.
    // Sent in stage-logical units so peers at other zoom levels agree.
    //
    // Read from the stage rather than the event: Konva suppresses stage
    // pointermove for the duration of a drag or transform, but it still keeps
    // the stage's pointer position current, so this stays live throughout.
    const broadcastPointerPosition = useCallback(() => {
        const point = stageInstance.current?.getPointerPosition();
        if (!point) return;
        engine?.sendPointer(point.x / stageScaleFactor, point.y / stageScaleFactor);
    }, [engine, stageScaleFactor]);

    const handleTouchMove = (e: KonvaEventObject<TouchEvent | MouseEvent>) => {
        e.evt.preventDefault();
        broadcastPointerPosition();
        const currentSelectedIds = useEditorStore.getState().selectedLayerIds;
        const currentSelectedLayer = currentSelectedIds[0]
            ? useEditorStore.getState().layers.get(Number.parseInt(currentSelectedIds[0], 10))
            : undefined;
        if (isErasing) {
            const point = e.target.getStage()?.getPointerPosition();
            if (!point) return;

            const cursor = {
                x: point.x / stageScaleFactor,
                y: point.y / stageScaleFactor
            };
            setEraserCursor(cursor);

            const gesture = eraserGestureRef.current;
            const isPrimaryPointer =
                (isTouchEvent(e.evt) && e.evt.touches.length === 1) ||
                (e.evt instanceof MouseEvent && e.evt.buttons === 1);
            if (!gesture || !isPrimaryPointer) return;

            const lastX = gesture.path[gesture.path.length - 2];
            const lastY = gesture.path[gesture.path.length - 1];
            if (lastX !== cursor.x || lastY !== cursor.y) {
                const batch = appendEraserPoint(gesture.path, cursor.x, cursor.y);
                if (batch) {
                    gesture.didProcessBatch = true;
                    processEraserBatch(gesture, batch);
                }
                setEraserPreviewPath([...gesture.path]);
            }
            return;
        }
        if (e.evt instanceof MouseEvent) {
            const targetId =
                !isDrawing && e.evt.buttons === 0 && !trRef.current?.isTransforming()
                    ? resolveLayerIdFromTarget(e.target)
                    : null;
            const nextHoveredLayerId =
                targetId && !currentSelectedIds.includes(targetId) ? targetId : null;
            setHoveredLayerId(nextHoveredLayerId);
        }
        const isTwoFingerTouch = isTouchEvent(e.evt) && e.evt.touches.length >= 2;
        if (isDrawing) {
            if (!isTwoFingerTouch) {
                if (e.evt instanceof MouseEvent && e.evt.buttons !== 1) return;
                const stage = e.target.getStage();
                const point = stage?.getPointerPosition();
                if (!point) return;
                setCurrentLine((l) =>
                    l.concat([point.x / stageScaleFactor, point.y / stageScaleFactor])
                );
                return;
            } else {
                setCurrentLine([]);
            }
        }
        const gesture = mapTouchGesture.current;
        if (isTouchEvent(e.evt) && gesture?.completed) return;
        if (isTouchEvent(e.evt) && e.evt.touches.length === 2 && gesture) {
            const stage = e.target.getStage();
            const node = stage?.findOne<Konva.Shape>(`#${gesture.numericId}`);
            if (node?.isDragging()) node.stopDrag();
            const [first, second] = Array.from(e.evt.touches);
            const distance = Math.hypot(
                second.clientX - first.clientX,
                second.clientY - first.clientY
            );
            const centerY = (first.clientY + second.clientY) / 2;
            const centerX = (first.clientX + second.clientX) / 2;
            gesture.kind ??= classifyMapTouchGesture(
                gesture.startDistance,
                distance,
                gesture.startCenterY,
                centerY
            );
            if (gesture.kind === 'zoom') {
                updateMapViewByGesture(
                    gesture.numericId,
                    mapPinchZoomDelta(gesture.lastDistance, distance),
                    0,
                    { clientX: centerX, clientY: centerY }
                );
            } else if (gesture.kind === 'pitch') {
                updateMapViewByGesture(
                    gesture.numericId,
                    0,
                    mapPitchDelta(gesture.lastCenterY, centerY)
                );
            }
            if (gesture.kind) {
                gesture.lastDistance = distance;
                gesture.lastCenterY = centerY;
            }
            return;
        }
        if (
            isTouchEvent(e.evt) &&
            e.evt.touches.length === 2 &&
            currentSelectedIds.length > 0 &&
            currentSelectedLayer?.type !== 'image' &&
            !currentSelectedLayer?.config.locked &&
            trRef.current
        ) {
            const stage = trRef.current.getStage();
            const node = stage?.findOne(`#${currentSelectedIds[0]}`);
            if (!node) return;
            if (node.isDragging()) node.stopDrag();

            const t1 = e.evt.touches[0];
            const t2 = e.evt.touches[1];
            const p1 = touchToStagePoint(stage!, t1);
            const p2 = touchToStagePoint(stage!, t2);
            const dist = getDistance(p1, p2);
            const angle = getAngle(p1, p2);
            const center = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

            if (!lastDist.current || !lastAngle.current || !lastCenter.current) return;
            const scaleBy = dist / lastDist.current;
            const angleDelta = getAngleDelta(angle, lastAngle.current);
            const prevCenter = lastCenter.current;
            const radians = (angleDelta * Math.PI) / 180;
            const cos = Math.cos(radians);
            const sin = Math.sin(radians);
            const fromPrevCenterX = node.x() - prevCenter.x;
            const fromPrevCenterY = node.y() - prevCenter.y;
            const rotatedScaledX = (fromPrevCenterX * cos - fromPrevCenterY * sin) * scaleBy;
            const rotatedScaledY = (fromPrevCenterX * sin + fromPrevCenterY * cos) * scaleBy;
            const newX = center.x + rotatedScaledX;
            const newY = center.y + rotatedScaledY;

            const newScaleX = Math.round(node.scaleX() * scaleBy * 1000) / 1000;
            const newScaleY = Math.round(node.scaleY() * scaleBy * 1000) / 1000;
            const canApplyScale =
                newScaleX > 0.1 && newScaleX < 10 && newScaleY > 0.1 && newScaleY < 10;
            if (canApplyScale) {
                node.scaleX(newScaleX);
                node.x(newX);
                node.scaleY(newScaleY);
                node.y(newY);
            }
            node.rotation(node.rotation() + angleDelta);
            trRef.current.getLayer()?.batchDraw();
            engine?.broadcastBinaryMove(
                parseInt(currentSelectedIds[0]),
                Math.round(node.x()),
                Math.round(node.y()),
                Math.round(node.width()),
                Math.round(node.height()),
                Math.round(node.scaleX() * 1000) / 1000,
                Math.round(node.scaleY() * 1000) / 1000,
                Math.round(node.rotation())
            );

            lastDist.current = dist;
            lastAngle.current = angle;
            lastCenter.current = center;
            return;
        }
        if (isTouchEvent(e.evt) && e.evt.touches.length === 2) {
            if (e.evt.targetTouches && e.evt.targetTouches.length > 1) {
                const currentX = e.evt.touches[0].screenX;
                const deltaX = currentX - lastX.current;
                if (stageSlot.current) {
                    stageSlot.current.scrollLeft = stageLastX.current - deltaX;
                }
                return;
            }
        }
    };

    const finishEraserGesture = () => {
        const gesture = eraserGestureRef.current;
        if (!gesture) return;

        if (gesture.path.length > 2 || !gesture.didProcessBatch) {
            processEraserBatch(gesture, gesture.path);
        }
        const result = gesture.result;

        if (result.status === 'changed') {
            commitLineErase(gesture.numericId, result.paths);
        } else if (result.status === 'failed') {
            toast.error(getLineEraseFailureMessage(result.reason));
        }

        eraserGestureRef.current = null;
        setEraserPreviewPath([]);
        setErasedLinePreview(null);
    };

    const handleTouchEnd = (e: KonvaEventObject<TouchEvent | MouseEvent>) => {
        if (isErasing) {
            finishEraserGesture();
            if (isTouchEvent(e.evt)) setEraserCursor(null);
            return;
        }
        if (isTouchEvent(e.evt) && mapTouchGesture.current && e.evt.touches.length < 2) {
            if (!mapTouchGesture.current.completed) {
                mapTouchGesture.current.completed = true;
                useEditorStore.getState().flushMapViewUpdate();
            }
            if (e.evt.touches.length === 0) {
                mapTouchGesture.current = null;
                setIsPinching(false);
            }
            lastDist.current = null;
            lastAngle.current = null;
            lastCenter.current = null;
            return;
        }
        if (isTouchEvent(e.evt) && e.evt.touches.length < 2) setIsPinching(false);
        const currentSelectedIds = useEditorStore.getState().selectedLayerIds;
        const shouldFinalizeFromStage = isTouchEvent(e.evt) && isPinching;
        if (shouldFinalizeFromStage && currentSelectedIds.length && trRef.current) {
            const stage = trRef.current.getStage();
            const node = stage?.findOne<Konva.Shape>(`#${currentSelectedIds[0]}`);
            if (node)
                handleTransformEnd(
                    { target: node, type: 'transformend' } as Pick<
                        KonvaEventObject<Event>,
                        'target' | 'type'
                    >,
                    parseInt(currentSelectedIds[0])
                );
        }
        // Without enough point this is probably a missfire
        if (currentLine.length > 4) {
            addLineLayer(currentLine);
        }
        setCurrentLine([]);
        lastDist.current = null;
        lastAngle.current = null;
        lastCenter.current = null;
    };

    const handleStageMouseLeave = (e: KonvaEventObject<MouseEvent>) => {
        setHoveredLayerId(null);
        setEraserCursor(null);
        // Stops the presence heartbeat, so peers age this cursor out instead of
        // holding it at the edge of the stage indefinitely.
        engine?.stopPointerBroadcast();
        handleTouchEnd(e);
    };

    const handleStageWheel = useCallback(
        (e: KonvaEventObject<WheelEvent>) => {
            const slot = stageSlot.current;
            if (!slot) return;
            const { clientX, clientY, deltaX, deltaY, deltaMode, ctrlKey } = e.evt;
            if (isErasing) {
                e.evt.preventDefault();
                if (deltaY !== 0) setEraserWidth(adjustEraserWidth(eraserWidth, deltaY));
                return;
            }
            const numericId = selectedMapAtPoint(clientX, clientY);
            if (numericId !== null && deltaY !== 0) {
                e.evt.preventDefault();
                if (safariMapGestureActive.current) return;
                const pixels =
                    deltaY *
                    (deltaMode === WheelEvent.DOM_DELTA_LINE
                        ? 16
                        : deltaMode === WheelEvent.DOM_DELTA_PAGE
                          ? slot.clientHeight
                          : 1);
                const boundedPixels = Math.max(-120, Math.min(120, pixels));
                if (ctrlKey)
                    updateMapViewByGesture(numericId, -boundedPixels * 0.01, 0, {
                        clientX,
                        clientY
                    });
                else updateMapViewByGesture(numericId, 0, mapScrollPitchDelta(boundedPixels));
                return;
            }
            const delta = deltaX + deltaY;
            if (delta === 0) return;
            e.evt.preventDefault();
            slot.scrollLeft += delta;
        },
        [eraserWidth, isErasing, selectedMapAtPoint, setEraserWidth, updateMapViewByGesture]
    );

    useEffect(() => {
        const slot = stageSlot.current;
        if (!slot || navigator.maxTouchPoints > 0) return;
        type SafariGestureEvent = Event & { clientX: number; clientY: number; scale: number };
        let activeMapId: number | null = null;
        let lastScale = 1;
        const onStart = (event: Event) => {
            const gesture = event as SafariGestureEvent;
            activeMapId = selectedMapAtPoint(gesture.clientX, gesture.clientY);
            if (activeMapId === null) return;
            lastScale = gesture.scale || 1;
            safariMapGestureActive.current = true;
            event.preventDefault();
        };
        const onChange = (event: Event) => {
            if (activeMapId === null) return;
            const gesture = event as SafariGestureEvent;
            event.preventDefault();
            const scale = gesture.scale || 1;
            updateMapViewByGesture(activeMapId, mapPinchZoomDelta(lastScale, scale), 0, {
                clientX: gesture.clientX,
                clientY: gesture.clientY
            });
            lastScale = scale;
        };
        const onEnd = (event: Event) => {
            if (activeMapId === null) return;
            event.preventDefault();
            activeMapId = null;
            safariMapGestureActive.current = false;
            useEditorStore.getState().flushMapViewUpdate();
        };
        slot.addEventListener('gesturestart', onStart, { passive: false });
        slot.addEventListener('gesturechange', onChange, { passive: false });
        slot.addEventListener('gestureend', onEnd, { passive: false });
        return () => {
            slot.removeEventListener('gesturestart', onStart);
            slot.removeEventListener('gesturechange', onChange);
            slot.removeEventListener('gestureend', onEnd);
            safariMapGestureActive.current = false;
        };
    }, [selectedMapAtPoint, updateMapViewByGesture]);
    const handlePreviewScrollTo = useCallback((scrollLeft: number) => {
        const slot = stageSlot.current;
        if (slot) slot.scrollLeft = scrollLeft;
    }, []);

    useEffect(() => {
        // A Group's child changes do not automatically refresh its Transformer.
        if (selectedLayerIds.length === 1 && trRef.current) {
            // A drawn line moves and resizes like any layer; locked layers get the dashed,
            // handle-free outline.
            const node = trRef.current.getStage()?.findOne(`#${selectedLayerIds[0]}`);
            if (node) {
                trRef.current.nodes([node]);
                trRef.current.getLayer()?.batchDraw();
            } else {
                trRef.current.nodes([]);
                trRef.current.getLayer()?.batchDraw();
            }
        } else if (trRef.current) {
            trRef.current.nodes([]);
            trRef.current.getLayer()?.batchDraw();
        }
    }, [isSingleSelectedLayerLocked, selectedLayerIds, selectedLineLayer, isSelectedTiledRenderer]);

    useEffect(() => {
        const transformer = hoverTrRef.current;
        if (!transformer) return;

        const node = hoverHintLayerId
            ? transformer.getStage()?.findOne(`#${hoverHintLayerId}`)
            : undefined;
        transformer.nodes(node ? [node] : []);
        transformer.getLayer()?.batchDraw();
    }, [hoverHintLayerId, layers]);

    // The slide's one background (decision 88): a built-in still or a screen program's still.
    const background = useEditorStore(
        (s) => s.slides.find((slide) => slide.id === s.activeSlideId)?.program
    );
    const program = screenProgramOf(background);
    const builtIn = background?.kind === 'builtin' ? background : undefined;
    const branch = useEditorStore((s) => s.workspaceBranch);
    const slideId = useEditorStore((s) => s.activeSlideId);
    const stillKey = JSON.stringify([
        slideScopeKey,
        branch,
        program,
        columns,
        rows,
        screenWidth,
        screenHeight
    ]);

    const sourceId = projectId && branch ? projectId + ':' + branch : projectId;
    const captures: Capture[] = [];
    const images = new Map<number, string>();
    for (const l of sortedLayers) {
        if (l.type !== 'web' || !l.url.startsWith('vizzy:element/')) continue;
        const key = JSON.stringify([slideScopeKey, l.numericId, l.url, l.programValues]);
        images.set(l.numericId, key);
        captures.push({
            key,
            entry: l.url.slice(6),
            width: l.config.width,
            height: l.config.height,
            params: l.programValues ?? {}
        });
    }
    if (program)
        captures.push({
            key: stillKey,
            entry: 'slide/' + program.name,
            cue: program.cue,
            width: columns * screenWidth,
            height: rows * screenHeight,
            params: program.parameters ?? {}
        });
    const [drafts, setDrafts] = useState<Map<string, ImageBitmap>>(() => new Map());
    const receiveImage = useCallback(
        (key: string, image?: ImageBitmap) =>
            setDrafts((old) => {
                const next = new Map(old);
                if (image) next.set(key, image);
                else next.delete(key);
                return next;
            }),
        []
    );
    const previousImages = useRef<Map<string, ImageBitmap>>(new Map());
    useEffect(() => {
        for (const [key, image] of previousImages.current)
            if (drafts.get(key) !== image) image.close();
        previousImages.current = drafts;
    }, [drafts]);
    useEffect(
        () => () => {
            for (const image of previousImages.current.values()) image.close();
        },
        []
    );
    // The editor shows stills of programmable content, never the program running (decision 13a).
    const backgroundImage = drafts.get(stillKey);
    const stagePixelWidth = columns * screenWidth * stageScaleFactor;
    const stagePixelHeight = rows * screenHeight * stageScaleFactor;
    const visibleMapLayers = sortedLayers
        .filter(
            (layer): layer is EditorMapLayer =>
                layer.type === 'map' &&
                (layer.config.visible || selectedLayerIdSet.has(layer.numericId.toString()))
        )
        .sort((a, b) => a.numericId - b.numericId);

    useEffect(() => {
        uploadRef.current = uploadFile;
    });

    return (
        <>
            {sourceId && slideId && captures.length > 0 && (
                <DraftStills
                    source={sourceId}
                    slide={slideId}
                    items={captures}
                    onImage={receiveImage}
                />
            )}
            {readOnly ? null : (
                <>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="video/mp4"
                        aria-label="Choose a video"
                        onChange={handleUpload}
                        className="hidden"
                    />
                    <EditorToolRow onChooseVideo={() => fileInputRef.current?.click()} />
                    <SlideMenu place={slideMenu} onClose={() => setSlideMenu(null)} />
                    {projectId && <EditorRequests projectId={projectId} />}
                </>
            )}
            <SlatePreview
                stageSlot={stageSlot}
                stageScaleFactor={stageScaleFactor}
                previewScopeKey={slideScopeKey}
                onScrollTo={handlePreviewScrollTo}
                onWheel={handleStageWheel}
            />
            <div
                ref={stageWrapper}
                className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
            >
                {readOnly ? null : <EditorToolOptions />}
                <div
                    ref={stageSlot}
                    id="slate"
                    onDragOver={handleStageDragOver}
                    onDrop={handleStageDrop}
                    onContextMenu={(e) => {
                        // Text editing keeps the browser's own menu (spelling, paste as text).
                        if (readOnly || isTypingTarget(e.target) || editingTextLayerId !== null)
                            return;
                        e.preventDefault();
                        cancelLongPress();
                        openSlideMenu(e.clientX, e.clientY);
                    }}
                    onTouchStart={(e) => {
                        cancelLongPress();
                        const touch = e.touches[0];
                        if (readOnly || e.touches.length !== 1 || isTypingTarget(e.target)) return;
                        const { clientX: x, clientY: y } = touch;
                        longPress.current = {
                            x,
                            y,
                            timer: setTimeout(() => {
                                longPress.current = null;
                                if (useEditorStore.getState().editingTextLayerId === null)
                                    openSlideMenu(x, y);
                            }, LONG_PRESS_MS)
                        };
                    }}
                    onTouchMove={(e) => {
                        const start = longPress.current;
                        const touch = e.touches[0];
                        if (
                            start &&
                            Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10
                        )
                            cancelLongPress();
                    }}
                    onTouchEnd={cancelLongPress}
                    onTouchCancel={cancelLongPress}
                    style={{
                        touchAction:
                            singleSelectedLayer?.type === 'image' &&
                            !isSingleSelectedLayerLocked &&
                            !isDrawing
                                ? 'none'
                                : undefined
                    }}
                    /* Reserve the horizontal gutter. Auto toggles it when scaling to clientHeight changes whether the stage fits. */
                    className="relative flex min-h-0 min-w-0 flex-1 overflow-x-scroll overflow-y-hidden border-b border-line bg-raised"
                >
                    {/* Auto margins centre a wall that fits; one wider than the slot starts at its left edge and scrolls. */}
                    <div
                        ref={stageBox}
                        style={{
                            position: 'relative',
                            flexShrink: 0,
                            margin: 'auto',
                            width: stagePixelWidth,
                            height: stagePixelHeight
                        }}
                    >
                        {builtIn && (
                            <Stage
                                width={stagePixelWidth}
                                height={stagePixelHeight}
                                scaleX={stageScaleFactor}
                                scaleY={stageScaleFactor}
                                listening={false}
                                style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
                            >
                                <FastLayer listening={false}>
                                    <BuiltInStill
                                        clock={engine}
                                        background={builtIn}
                                        previewScale={stageScaleFactor}
                                        layout={stageLayout}
                                    />
                                </FastLayer>
                            </Stage>
                        )}
                        {/* Large invisible map previews must not expand the slate's scroll area. */}
                        <div
                            aria-hidden="true"
                            style={{
                                position: 'absolute',
                                inset: 0,
                                pointerEvents: 'none',
                                overflow: 'hidden',
                                zIndex: 1
                            }}
                        >
                            {projectId
                                ? visibleMapLayers.map((layer) => (
                                      <EditorMapOverlay
                                          key={`map_overlay_${slideScopeKey}/${layer.numericId}`}
                                          layer={layer}
                                          projectId={projectId}
                                          previewKey={`${slideScopeKey}/${layer.numericId}`}
                                          stageScaleFactor={stageScaleFactor}
                                      />
                                  ))
                                : null}
                        </div>
                        <Stage
                            ref={stageInstance}
                            className="editor-composition"
                            width={stagePixelWidth}
                            height={stagePixelHeight}
                            onMouseDown={handleStageInteractionStart}
                            onMouseMove={handleTouchMove}
                            onMouseUp={handleTouchEnd}
                            onMouseLeave={handleStageMouseLeave}
                            onWheel={handleStageWheel}
                            onTouchStart={handleStageInteractionStart}
                            onTouchMove={handleTouchMove}
                            onTouchEnd={handleTouchEnd}
                            onTouchCancel={handleTouchEnd}
                            scaleX={stageScaleFactor}
                            scaleY={stageScaleFactor}
                            style={{
                                position: 'absolute',
                                inset: 0,
                                zIndex: 2,
                                ...(placing ? { cursor: 'crosshair' } : {})
                            }}
                        >
                            <FastLayer listening={false}>
                                {getStageSurface(stageLayout, { screens: !builtIn })}
                                {backgroundImage ? (
                                    <KonvaImage
                                        image={backgroundImage}
                                        width={columns * screenWidth}
                                        height={rows * screenHeight}
                                        listening={false}
                                    />
                                ) : null}
                            </FastLayer>
                            {/* A project viewer's slide takes no selection, drag or text editing. */}
                            <KonvaLayer listening={!readOnly}>
                                {/* oxlint-disable-next-line react-hooks-js/refs */}
                                {sortedLayers.map((layer) => {
                                    const isHidden = !layer.config.visible;
                                    const isSelected = selectedLayerIdSet.has(
                                        layer.numericId.toString()
                                    );
                                    const isLocked = Boolean(layer.config.locked);
                                    if (isHidden && !isSelected) return null;

                                    const hiddenOpacity = isHidden ? 0.3 : 1;

                                    const props = {
                                        listening: !isDrawing && !isErasing,
                                        isDrawing: isDrawing || isErasing,
                                        isPinching,
                                        isLocked,
                                        opacity: hiddenOpacity,
                                        onSelect: (
                                            e: KonvaEventObject<MouseEvent | TouchEvent>
                                        ) => {
                                            if (e.evt instanceof MouseEvent && e.evt.button !== 0)
                                                return;
                                            const selectionModifiers = getCanvasSelectionModifiers(
                                                e.evt,
                                                isLocked
                                            );
                                            if (!selectionModifiers) return;
                                            toggleLayerSelection(
                                                layer.numericId.toString(),
                                                selectionModifiers.isShiftClick,
                                                selectionModifiers.isCtrlClick
                                            );
                                        },
                                        onTransform: (e: KonvaEventObject<Event>) =>
                                            handleTransform(e, layer.numericId),
                                        onTransformEnd: (e: KonvaEventObject<Event>) =>
                                            handleTransformEnd(e, layer.numericId)
                                    };

                                    if (layer.type === 'image') {
                                        return (
                                            <KonvaStaticImage
                                                key={`spi_${layer.numericId}`}
                                                layer={layer}
                                                {...props}
                                            />
                                        );
                                    }
                                    if (layer.type === 'video')
                                        return (
                                            <KonvaVideo
                                                key={`vid_${layer.numericId}`}
                                                layer={layer}
                                                {...props}
                                            />
                                        );
                                    if (layer.type === 'text') {
                                        return (
                                            <KonvaTextLayer
                                                key={`txt_${layer.numericId}`}
                                                layer={layer}
                                                isDrawing={props.isDrawing}
                                                isPinching={props.isPinching}
                                                isLocked={props.isLocked}
                                                opacity={hiddenOpacity}
                                                onSelect={props.onSelect}
                                                onDblClick={() => {
                                                    if (!props.isLocked)
                                                        startTextEditing(layer.numericId);
                                                }}
                                                onTransform={props.onTransform}
                                                onTransformEnd={props.onTransformEnd}
                                            />
                                        );
                                    }
                                    if (layer.type === 'map') {
                                        return (
                                            <KonvaMapLayer
                                                key={`map_${layer.numericId}`}
                                                layer={layer}
                                                previewKey={`${slideScopeKey}/${layer.numericId}`}
                                                selected={isSelected}
                                                {...props}
                                            />
                                        );
                                    }
                                    if (layer.type === 'web') {
                                        return (
                                            <KonvaWebLayer
                                                draftImage={drafts.get(
                                                    images.get(layer.numericId) ?? ''
                                                )}
                                                key={`web_${layer.numericId}`}
                                                layer={layer}
                                                {...props}
                                            />
                                        );
                                    }
                                    if (layer.type === 'shape') {
                                        const commonProps = {
                                            id: layer.numericId.toString(),
                                            x: layer.config.cx,
                                            y: layer.config.cy,
                                            rotation: layer.config.rotation,
                                            scaleX: layer.config.scaleX,
                                            scaleY: layer.config.scaleY,
                                            opacity: hiddenOpacity,
                                            listening: props.listening,
                                            draggable:
                                                !props.isDrawing &&
                                                !props.isPinching &&
                                                !props.isLocked,
                                            onClick: props.onSelect,
                                            onTap: props.onSelect,
                                            onDragMove: props.onTransform,
                                            onTransform: props.onTransform,
                                            onDragEnd: props.onTransformEnd,
                                            onTransformEnd: props.onTransformEnd,
                                            fill: layer.fill,
                                            stroke: layer.strokeColor,
                                            strokeWidth: layer.strokeWidth
                                        };

                                        if (layer.shape === 'rectangle') {
                                            return (
                                                <Rect
                                                    key={`shape_${layer.numericId}`}
                                                    {...commonProps}
                                                    width={layer.config.width}
                                                    height={layer.config.height}
                                                    offsetX={layer.config.width / 2}
                                                    offsetY={layer.config.height / 2}
                                                    cornerRadius={layer.cornerRadius}
                                                    dash={layer.strokeDash}
                                                    dashOffset={(layer.strokeDash[0] ?? 0) / 2}
                                                    lineCap="round"
                                                    lineJoin="round"
                                                />
                                            );
                                        }
                                        if (layer.shape === 'oval') {
                                            return (
                                                <Ellipse
                                                    key={`shape_${layer.numericId}`}
                                                    {...commonProps}
                                                    radiusX={layer.config.width / 2}
                                                    radiusY={layer.config.height / 2}
                                                    dash={layer.strokeDash}
                                                    lineCap="round"
                                                    lineJoin="round"
                                                />
                                            );
                                        }
                                    }
                                    if (layer.type === 'line') {
                                        const previewLayer =
                                            isErasing &&
                                            erasedLinePreview?.numericId === layer.numericId
                                                ? {
                                                      ...layer,
                                                      linePaths: erasedLinePreview.linePaths
                                                  }
                                                : layer;
                                        return (
                                            <KonvaLineSegments
                                                key={`lin_${layer.numericId}`}
                                                id={layer.numericId.toString()}
                                                layer={previewLayer}
                                                listening={props.listening}
                                                opacity={hiddenOpacity}
                                                onClick={props.onSelect}
                                                onTap={props.onSelect}
                                                // A thin stroke stays easy to pick up and drag.
                                                hitStrokeWidth={Math.max(
                                                    layer.strokeWidth,
                                                    16 / stageScaleFactor
                                                )}
                                                group={{
                                                    draggable:
                                                        !props.isDrawing &&
                                                        !props.isPinching &&
                                                        !props.isLocked,
                                                    onDragMove: props.onTransform,
                                                    onDragEnd: props.onTransformEnd,
                                                    onTransform: props.onTransform,
                                                    onTransformEnd: props.onTransformEnd
                                                }}
                                                shadowForStrokeEnabled={
                                                    selectedLayerIds[0] ===
                                                        layer.numericId.toString() &&
                                                    !layer.config.locked
                                                }
                                                shadowColor="#00a1ff"
                                                shadowBlur={10}
                                                shadowOffsetY={20}
                                                shadowOffsetX={20}
                                                shadowOpacity={1}
                                            />
                                        );
                                    }
                                    return null;
                                })}
                                {currentLine.length > 3 && (
                                    <Line
                                        key="new-line"
                                        points={currentLine}
                                        stroke={strokeColor}
                                        strokeWidth={strokeWidth}
                                        dash={strokeDash}
                                        dashEnabled={true}
                                        tension={0.5}
                                        lineCap="round"
                                        lineJoin="round"
                                    />
                                )}
                                {isErasing && eraserPreviewPath.length > 2 ? (
                                    <Line
                                        points={eraserPreviewPath}
                                        stroke="rgba(148, 163, 184, 0.4)"
                                        strokeWidth={eraserWidth}
                                        lineCap="round"
                                        lineJoin="round"
                                        listening={false}
                                    />
                                ) : null}
                                {isErasing && eraserCursor ? (
                                    <Circle
                                        x={eraserCursor.x}
                                        y={eraserCursor.y}
                                        radius={eraserWidth / 2}
                                        fill="rgba(255, 255, 255, 0.08)"
                                        stroke="rgba(255, 255, 255, 0.7)"
                                        strokeWidth={2 / stageScaleFactor}
                                        listening={false}
                                    />
                                ) : null}
                                <Transformer
                                    ref={hoverTrRef}
                                    listening={false}
                                    resizeEnabled={false}
                                    rotateEnabled={false}
                                    enabledAnchors={[]}
                                    borderStroke="rgba(148, 163, 184, 0.65)"
                                    borderStrokeWidth={1}
                                    borderDash={isHoveredLayerLocked ? [20, 12] : []}
                                    padding={0}
                                />
                                {selectedOutlineLayers.length > 1
                                    ? selectedOutlineLayers.map((layer) => (
                                          <Rect
                                              key={`selbox_${layer.numericId}`}
                                              id={`selbox_${layer.numericId}`}
                                              x={layer.config.cx}
                                              y={layer.config.cy}
                                              width={layer.config.width}
                                              height={layer.config.height}
                                              offsetX={layer.config.width / 2}
                                              offsetY={layer.config.height / 2}
                                              rotation={layer.config.rotation}
                                              scaleX={layer.config.scaleX}
                                              scaleY={layer.config.scaleY}
                                              stroke="#00a1ff"
                                              strokeWidth={6}
                                              dash={layer.config.locked ? [20, 12] : []}
                                              opacity={1}
                                              listening={false}
                                          />
                                      ))
                                    : null}
                                {showGrid && getStageGridLines(stageLayout, 2)}
                                {isSnapping && manipulating ? (
                                    <SnapGridLines
                                        layout={stageLayout}
                                        grid={snapGrid}
                                        scale={stageScaleFactor}
                                    />
                                ) : null}
                                <Transformer
                                    ref={trRef}
                                    flipEnabled={false}
                                    listening={!isSingleSelectedLayerLocked}
                                    resizeEnabled={!isSingleSelectedLayerLocked}
                                    rotateEnabled={!isSingleSelectedLayerLocked}
                                    anchorCornerRadius={10}
                                    anchorSize={20}
                                    borderDash={isSingleSelectedLayerLocked ? [20, 12] : []}
                                    enabledAnchors={(() => {
                                        if (isSingleSelectedLayerLocked) return [];
                                        const selectedId = selectedLayerIds[0];
                                        if (!selectedId) return undefined;
                                        const selected = layers.get(parseInt(selectedId, 10));
                                        if (selected?.type !== 'text') return undefined;
                                        return [
                                            'top-left',
                                            'top-center',
                                            'top-right',
                                            'middle-left',
                                            'middle-right',
                                            'bottom-left',
                                            'bottom-center',
                                            'bottom-right'
                                        ] as const;
                                    })()}
                                    boundBoxFunc={(oldBox, newBox) => {
                                        if (
                                            Math.abs(newBox.width) < 5 ||
                                            Math.abs(newBox.height) < 5
                                        )
                                            return oldBox;
                                        return newBox;
                                    }}
                                />
                            </KonvaLayer>
                            <PeerCursors key={slideScopeKey} stageScaleFactor={stageScaleFactor} />
                        </Stage>
                        {singleSelectedLayer &&
                            !manipulating &&
                            editingTextLayerId === null &&
                            projectId &&
                            sourceId && (
                                <SelectionTag
                                    layer={singleSelectedLayer}
                                    scale={stageScaleFactor}
                                    projectId={projectId}
                                    source={sourceId}
                                />
                            )}
                    </div>
                </div>
            </div>
        </>
    );
}

// --- VITE HMR DEFENSE STRATEGY ---
if (import.meta.hot) {
    import.meta.hot.dispose(() => {
        if (typeof window !== 'undefined') {
            window.__EDITOR_RELOADING__ = true;
        }
    });
}
