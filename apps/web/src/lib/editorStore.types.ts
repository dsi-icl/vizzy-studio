import type { SnapGrid, StageLayout } from '@repo/db/schema';

import type { ConnectionStatus } from './reconnectingWs';
import type { Layer, LayerWithEditorState, ScreenProgram, Slide } from './types';

export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

/** The inspector's tabs beside the canvas (prototype `VK.inspector`). */
export type InspectorTab = 'element' | 'slide' | 'layers' | 'media';

export interface LayerClipboard {
    projectId: string;
    layers: LayerWithEditorState[];
    pasteCount: number;
    /** What the copy wrote to the system clipboard, or null if it could not (decision 89). */
    marker: string | null;
}

/** Quick styles from the slide menu; each applies to the selected shapes and drawn lines. */
export type LayerStyle = Partial<{
    fill: string;
    strokeColor: string;
    strokeWidth: number;
    strokeDash: number[];
}>;

/** Elements placed by clicking the slide after choosing their tool. */
export type PlaceKind = 'text' | 'rectangle' | 'oval';

export interface EditorState {
    // ── State ──
    projectId: string | null;
    workspaceBranch?: string;
    projectName: string | null;
    stageId: string | null;
    stageName: string | null;
    stageLayout: StageLayout;
    /** The stage's own snap divisions (decision 87); resolve with `snapGridOf`. */
    stageSnapGrid: SnapGrid | undefined;
    parentSaveMessage: string | null;
    layers: Map<number, LayerWithEditorState>;
    selectedLayerIds: string[];
    hoveredLayerId: string | null;
    layerClipboard: LayerClipboard | null;
    slides: Slide[];
    activeSlideId: string | null;
    selectedSlides: string[];
    lastSelectedSlide: string | null;
    lastSelectedLayerId: string | null;
    showSpacePreview: boolean;
    showGrid: boolean;
    isDrawing: boolean;
    isErasing: boolean;
    /** A chosen insert tool waiting for a click on the slide, which places it there. */
    placing: PlaceKind | null;
    eraserWidth: number;
    isSnapping: boolean;
    strokeColor: string;
    strokeWidth: number;
    strokeDash: number[];
    shapeFill: string;
    /** Shared project palette, most recent first. Server-owned. */
    recentColours: string[];
    shapeStroke: string;
    rectangleCornerRadius: number;
    editingTextLayerId: number | null;
    inspectorTab: InspectorTab;

    // ── Wall binding ──
    boundWallId: string | null;

    // ── Connection state ──
    connectionStatus: ConnectionStatus;

    // ── Commit tracking ──
    commitId: string | null;

    // ── Save pipeline state ──
    loading: boolean;
    /** Local cancellation generation for pending media placement, never persisted. */
    placementEpoch: number;
    saveStatus: SaveStatus;
    headCommitId: string | null;
    insertionCenter: { x: number; y: number };
    insertionViewport: { width: number; height: number };

    // ── Actions ──
    loadProject: (projectId: string, commitId: string, slideId: string) => Promise<void>;
    switchSlide: (slideId: string) => Promise<void>;
    hydrate: (layers: LayerWithEditorState[]) => void;
    upsertLayer: (layer: LayerWithEditorState) => void;
    removeLayer: (numericId: number) => void;
    updateProgress: (numericId: number, progress: number, mediaProgress?: number) => void;
    updateLayerConfig: (numericId: number, config: Layer['config']) => void;
    updateMapView: (
        numericId: number,
        view: Partial<Extract<LayerWithEditorState, { type: 'map' }>['view']>
    ) => void;
    flushMapViewUpdate: () => void;
    queueMapLayerUpdate: (numericId: number) => void;
    toggleLayerVisibility: (numericId: number) => void;
    toggleLayerLock: (numericId: number) => void;
    deselectAllLayers: () => void;
    toggleLayerSelection: (id: string, isShiftClick: boolean, isCtrlClick: boolean) => void;
    setHoveredLayerId: (id: string | null) => void;
    copySelectedLayers: () => number;
    copyLayer: (numericId: number) => boolean;
    /** Pastes the layer clipboard, cascading from the copy or centred on `at` (wall pixels). */
    pasteLayers: (at?: { x: number; y: number }) => string[];
    cutSelectedLayers: () => number;
    duplicateSelectedLayers: () => string[];
    selectAllLayers: () => void;
    bringForward: () => void;
    sendBackward: () => void;
    distributeSelectedLayers: (axis: 'horizontal' | 'vertical') => void;
    renameLayer: (numericId: number, label: string) => void;
    styleSelectedLayers: (style: LayerStyle) => void;
    deleteSelectedLayer: () => void;
    bringToFront: () => void;
    sendToBack: () => void;
    alignSelectedLayers: (
        mode: 'left' | 'right' | 'top' | 'bottom' | 'center-horizontal' | 'center-vertical'
    ) => void;
    addTextLayer: (text?: string) => void;
    addMapLayer: () => void;
    addShapeLayer: (shape: 'rectangle' | 'oval') => void;
    addWebLayer: (entry?: string) => void;
    addLineLayer: (line: Array<number>) => void;
    commitLineErase: (numericId: number, linePaths: number[][]) => void;
    clearStage: () => void;
    reboot: () => void;
    reorderLayers: (layers: LayerWithEditorState[]) => void;
    setSlides: (slides: Slide[]) => void;
    setActiveSlideId: (id: string | null) => void;
    setSelectedSlides: (ids: string[]) => void;
    setStrokeColor: (color: string) => void;
    setStrokeWidth: (width: number) => void;
    setStrokeDash: (dash: number[]) => void;
    setShapeFill: (fill: string) => void;
    setRectangleCornerRadius: (radius: number) => void;
    setInsertionCenter: (x: number, y: number) => void;
    setInsertionViewport: (width: number, height: number) => void;
    markDirty: () => void;
    saveProject: (message: string) => void;
    allocateId: () => number;
    allocateZIndex: () => number;
    addSlide: (program?: ScreenProgram) => void;
    setBackground: (id: string, program?: Slide['program']) => void;
    copySlide: (slide: Slide) => Promise<void>;
    deleteSlide: (slideId: string) => Promise<void>;
    renameSlide: (slideId: string, name: string) => void;
    reorderSlides: (slides: Slide[]) => void;
    toggleSlideSelection: (id: string, isShiftClick: boolean, isCtrlClick: boolean) => void;
    toggleGrid: () => void;
    toggleDrawing: () => void;
    setErasing: (isErasing: boolean) => void;
    setEraserWidth: (width: number) => void;
    toggleSnapping: () => void;
    toggleSpacePreview: () => void;
    startTextEditing: (numericId: number) => void;
    stopTextEditing: () => void;
    setInspectorTab: (tab: InspectorTab) => void;
    /** The select tool: neither drawing nor erasing. */
    selectTool: () => void;
    /** Arms an insert tool: the next click on the slide places the element there. */
    armPlacement: (kind: PlaceKind) => void;
}

/** Helpers threaded from editorStore.ts into each slice factory. */
export interface SliceHelpers {
    /** Throttled upsert_layer broadcast — defined once at module level. */
    sendLayerUpdate: (layer: LayerWithEditorState, origin: string) => void;
    queueMapLayerUpdate: (numericId: number) => void;
    flushMapViewUpdate: () => void;
    /** Broadcast slide metadata to bus — needs get() for commitId. */
    broadcastSlides: (
        slides: Slide[],
        createSlideId?: string,
        renameId?: string,
        binding?: {
            id: string;
            before: NonNullable<Slide['program']> | null;
            after: NonNullable<Slide['program']> | null;
        }
    ) => void;
    /** ID counter access — module-level state owned by editorStore.ts. */
    allocateId: () => number;
    allocateZIndex: () => number;
    setNextId: (n: number) => void;
    setNextZIndex: (n: number) => void;
    peekNextId: () => number;
    peekNextZIndex: () => number;
}
