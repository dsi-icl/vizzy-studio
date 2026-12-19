import { EditorEngine } from './editorEngine';
import type { EditorState, InspectorTab, PlaceKind, SliceHelpers } from './editorStore.types';
import { clampEraserWidth } from './eraser';

type SliceSet = (
    partial: Partial<EditorState> | ((s: EditorState) => Partial<EditorState>)
) => void;
type SliceGet = () => EditorState;

export function createUiSlice(set: SliceSet, get: SliceGet, helpers: SliceHelpers) {
    return {
        allocateId: helpers.allocateId,
        allocateZIndex: helpers.allocateZIndex,

        setHoveredLayerId: (hoveredLayerId: string | null) =>
            set((s) => (s.hoveredLayerId === hoveredLayerId ? s : { hoveredLayerId })),

        // Each sets the default for the next shape or line and styles the selection with it.
        setStrokeColor: (strokeColor: string) => {
            set({ strokeColor });
            get().styleSelectedLayers({ strokeColor });
        },

        setStrokeWidth: (strokeWidth: number) => {
            set({ strokeWidth });
            get().styleSelectedLayers({ strokeWidth });
        },

        setStrokeDash: (strokeDash: number[]) => {
            set({ strokeDash });
            get().styleSelectedLayers({ strokeDash });
        },

        setShapeFill: (fill: string) => {
            set({ shapeFill: fill });
            get().styleSelectedLayers({ fill });
        },

        setRectangleCornerRadius: (radius: number) => {
            if (!Number.isFinite(radius)) return;
            const cornerRadius = Math.max(0, radius);
            let didUpdateLayer = false;
            set((s) => {
                const newState: Partial<EditorState> = { rectangleCornerRadius: cornerRadius };
                if (s.selectedLayerIds.length === 1) {
                    const numericId = parseInt(s.selectedLayerIds[0]);
                    const layer = s.layers.get(numericId);
                    if (layer?.type === 'shape' && layer.shape === 'rectangle') {
                        const updatedLayer = { ...layer, cornerRadius };
                        const newLayers = new Map(s.layers);
                        newLayers.set(numericId, updatedLayer);
                        newState.layers = newLayers;
                        didUpdateLayer = true;
                        helpers.sendLayerUpdate(updatedLayer, 'editor:set_rectangle_corner_radius');
                    }
                }
                return newState;
            });
            if (didUpdateLayer) get().markDirty();
        },

        setInsertionCenter: (x: number, y: number) =>
            set((s) => {
                if (s.insertionCenter.x === x && s.insertionCenter.y === y) return s;
                return { insertionCenter: { x, y } };
            }),

        setInsertionViewport: (width: number, height: number) =>
            set((s) => {
                const nextWidth = Math.max(1, Math.round(width));
                const nextHeight = Math.max(1, Math.round(height));
                if (
                    s.insertionViewport.width === nextWidth &&
                    s.insertionViewport.height === nextHeight
                ) {
                    return s;
                }
                return { insertionViewport: { width: nextWidth, height: nextHeight } };
            }),

        markDirty: () => {
            set({ saveStatus: 'dirty' });
            EditorEngine.getInstance().sendDirty();
        },

        saveProject: (message: string) => {
            helpers.flushMapViewUpdate();
            set({ saveStatus: 'saving' });
            const engine = EditorEngine.getInstance();
            engine.requestSave(message);
        },

        toggleGrid: () => set((s) => ({ showGrid: !s.showGrid })),

        toggleDrawing: () =>
            set((s) => ({
                isDrawing: !s.isDrawing,
                isErasing: false,
                placing: null,
                selectedLayerIds: !s.isDrawing ? [] : s.selectedLayerIds
            })),

        setErasing: (isErasing: boolean) =>
            set((s) => ({
                isErasing,
                isDrawing: isErasing ? false : s.isDrawing,
                placing: isErasing ? null : s.placing
            })),

        setEraserWidth: (width: number) => set({ eraserWidth: clampEraserWidth(width) }),

        toggleSnapping: () => set((s) => ({ isSnapping: !s.isSnapping })),

        toggleSpacePreview: () => set((s) => ({ showSpacePreview: !s.showSpacePreview })),

        startTextEditing: (numericId: number) => {
            set({ editingTextLayerId: numericId });
        },

        stopTextEditing: () => set({ editingTextLayerId: null }),

        setInspectorTab: (inspectorTab: InspectorTab) => set({ inspectorTab }),

        selectTool: () => set({ isDrawing: false, isErasing: false, placing: null }),

        armPlacement: (kind: PlaceKind) =>
            set((s) => ({
                isDrawing: false,
                isErasing: false,
                placing: s.placing === kind ? null : kind
            }))
    };
}
