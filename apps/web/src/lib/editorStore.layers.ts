import { Throttler } from '@tanstack/pacer';

import { createPastedLayers, snapshotCopyableLayers } from './editorClipboard';
import { EditorEngine } from './editorEngine';
import {
    computeBackgroundFloorUpdates,
    computeBringToFrontUpdates,
    computeSendToBackUpdates
} from './editorLayerOrder';
import { resolveSelectedLayers } from './editorSelection';
import type { EditorState, SliceHelpers } from './editorStore.types';
import { fitSizeToViewport, MIN_LAYER_DIMENSION } from './fitSizeToViewport';
import { preserveImageDeepZoom } from './mediaUtils';
import {
    NetworkInfluenceSchema,
    NetworkSchema,
    NETWORK_WIDTH,
    NETWORK_HEIGHT,
    type Network
} from './network/schema';
import { getLineBounds } from './stageGeometry';
import {
    TEXT_DEFAULT_FONT_SIZE_PX,
    TEXT_DEFAULT_LAYER_HEIGHT_PX,
    TEXT_DEFAULT_LAYER_WIDTH_PX
} from './textRenderConfig';
import {
    DEFAULT_MAP_STYLE_ID,
    migrateLegacyLayers,
    type Layer,
    type LayerWithEditorState
} from './types';

type SliceSet = (
    partial: Partial<EditorState> | ((s: EditorState) => Partial<EditorState>)
) => void;
type SliceGet = () => EditorState;

const toNumericIds = (selectedLayerIds: string[]) =>
    selectedLayerIds.map((id) => Number.parseInt(id, 10)).filter((id) => Number.isFinite(id));

export function createLayerSlice(set: SliceSet, get: SliceGet, helpers: SliceHelpers) {
    const influenceSenders = new Map<
        number,
        {
            scope: string;
            sender: Throttler<(influence: NonNullable<Network['influence']>) => void>;
        }
    >();
    const scopeKey = () => {
        const { projectId, commitId, activeSlideId } = get();
        return `${projectId}/${commitId}/${activeSlideId}`;
    };
    const cancelInfluenceSend = (numericId: number) => {
        influenceSenders.get(numericId)?.sender.cancel();
        influenceSenders.delete(numericId);
    };
    const cancelAllInfluenceSends = () => {
        for (const { sender } of influenceSenders.values()) sender.cancel();
        influenceSenders.clear();
    };
    const queueInfluenceSend = (
        numericId: number,
        influence: NonNullable<Network['influence']>
    ) => {
        const scope = scopeKey();
        let entry = influenceSenders.get(numericId);
        if (entry?.scope !== scope) {
            cancelInfluenceSend(numericId);
            entry = {
                scope,
                sender: new Throttler(
                    (latest) => {
                        const layer = get().layers.get(numericId);
                        if (
                            scopeKey() !== scope ||
                            layer?.type !== 'graph' ||
                            layer.config.locked ||
                            !layer.network ||
                            JSON.stringify(layer.network.influence) !== JSON.stringify(latest)
                        )
                            return;
                        EditorEngine.getInstance().sendJSON({
                            type: 'network_influence',
                            numericId,
                            influence: latest
                        });
                    },
                    { wait: 100, leading: true, trailing: true }
                )
            };
            influenceSenders.set(numericId, entry);
        }
        entry.sender.maybeExecute(influence);
    };
    /**
     * Commit a batch of re-stacked layers. Broadcasts directly rather than through
     * helpers.sendLayerUpdate, which is throttled and would collapse a batch into a
     * single message.
     */
    const applyLayerUpdates = (updatedLayers: LayerWithEditorState[], origin: string) => {
        if (!updatedLayers.length) return;

        set((s) => {
            const newLayers = new Map(s.layers);
            for (const layer of updatedLayers) newLayers.set(layer.numericId, layer);
            return { layers: newLayers };
        });

        const highestZIndex = updatedLayers.reduce(
            (max, l) => Math.max(max, l.config.zIndex),
            Number.NEGATIVE_INFINITY
        );
        if (highestZIndex >= helpers.peekNextZIndex()) helpers.setNextZIndex(highestZIndex + 1);

        const engine = EditorEngine.getInstance();
        for (const layer of updatedLayers) {
            engine.sendJSON({ type: 'upsert_layer', origin, layer });
        }
        get().markDirty();
    };

    return {
        hydrate: (layers: LayerWithEditorState[]) => {
            cancelAllInfluenceSends();
            const engine = EditorEngine.getInstance();
            set((s) => {
                const mergedLayers = migrateLegacyLayers(layers).map((layer) => {
                    if (layer.type !== 'video') return layer;
                    const existing = s.layers.get(layer.numericId);
                    if (existing?.type === 'video') {
                        return { ...layer, playback: existing.playback };
                    }
                    const livePlayback = engine.getPlayback(layer.numericId);
                    return livePlayback ? { ...layer, playback: livePlayback } : layer;
                });
                // Reconnecting to the same slide must not discard local uploads.
                // Navigating clears the store first; a real remote id collision
                // wins and cancels that draft instead of overwriting a peer's work.
                if (!s.loading) {
                    const ids = new Set(mergedLayers.map((layer) => layer.numericId));
                    for (const layer of s.layers.values()) {
                        if (layer.isUploading && !ids.has(layer.numericId))
                            mergedLayers.push(layer);
                    }
                }

                helpers.setNextId(
                    mergedLayers.reduce((max, l) => Math.max(max, l.numericId), 0) + 5
                );
                helpers.setNextZIndex(
                    mergedLayers.reduce((max, l) => Math.max(max, l.config.zIndex), 0) + 5
                );

                return {
                    layers: new Map(mergedLayers.map((l) => [l.numericId, l])),
                    hoveredLayerId: null
                };
            });
        },

        upsertLayer: (layer: LayerWithEditorState) =>
            set((s) => {
                const existingLayer = s.layers.get(layer.numericId);
                const isNew = !existingLayer;
                const nextLayer =
                    existingLayer?.type === 'video' && layer.type === 'video'
                        ? { ...layer, playback: existingLayer.playback ?? layer.playback }
                        : preserveImageDeepZoom(existingLayer, layer);

                if (nextLayer.numericId >= helpers.peekNextId())
                    helpers.setNextId(nextLayer.numericId + 5);
                if (isNew) {
                    helpers.setNextZIndex(
                        (nextLayer.config.zIndex ?? 0) >= helpers.peekNextZIndex()
                            ? nextLayer.config.zIndex + 5
                            : helpers.peekNextZIndex() + 5
                    );
                }

                const newLayers = new Map(s.layers);
                newLayers.set(nextLayer.numericId, nextLayer);
                return { layers: newLayers };
            }),

        removeLayer: (numericId: number) => {
            cancelInfluenceSend(numericId);
            const wasUploading = get().layers.get(numericId)?.isUploading;
            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.delete(numericId);
                return {
                    layers: newLayers,
                    selectedLayerIds: s.selectedLayerIds.filter(
                        (id) => id !== numericId.toString()
                    ),
                    hoveredLayerId:
                        s.hoveredLayerId === numericId.toString() ? null : s.hoveredLayerId
                };
            });
            const engine = EditorEngine.getInstance();
            if (!wasUploading) engine.sendJSON({ type: 'delete_layer', numericId });
            get().markDirty();
        },

        updateProgress: (numericId: number, progress: number) =>
            set((s) => {
                const layer = s.layers.get(numericId);
                if (!layer) return s;
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, { ...layer, progress });
                return { layers: newLayers };
            }),

        updateLayerConfig: (numericId: number, config: Layer['config']) => {
            const layer = get().layers.get(numericId);
            if (!layer || layer.config.locked) return;
            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, { ...layer, config });
                return { layers: newLayers };
            });
            get().markDirty();
        },

        updateMapView: (
            numericId: number,
            patch: Partial<Extract<LayerWithEditorState, { type: 'map' }>['view']>
        ) => {
            let changed = false;
            set((s) => {
                const layer = s.layers.get(numericId);
                if (layer?.type !== 'map' || layer.config.locked) return s;
                const view = { ...layer.view, ...patch };
                if (
                    Object.keys(patch).every(
                        (key) =>
                            view[key as keyof typeof view] === layer.view[key as keyof typeof view]
                    )
                )
                    return s;
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, { ...layer, view });
                changed = true;
                return { layers: newLayers };
            });
            if (!changed) return;
            helpers.queueMapLayerUpdate(numericId);
            if (get().saveStatus !== 'dirty') get().markDirty();
        },

        toggleLayerVisibility: (numericId: number) => {
            const layer = get().layers.get(numericId);
            if (!layer) return;
            const updatedLayer = {
                ...layer,
                config: { ...layer.config, visible: !layer.config.visible }
            };
            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, updatedLayer);
                return { layers: newLayers };
            });
            const engine = EditorEngine.getInstance();
            engine.sendJSON({
                type: 'upsert_layer',
                origin: 'editor:toggle_layer_visibility',
                layer: updatedLayer
            });
            get().markDirty();
        },

        toggleLayerLock: (numericId: number) => {
            const layer = get().layers.get(numericId);
            if (!layer) return;
            const locked = !layer.config.locked;
            const updatedLayer = {
                ...layer,
                config: { ...layer.config, locked }
            };
            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, updatedLayer);
                return {
                    layers: newLayers,
                    editingTextLayerId:
                        locked && s.editingTextLayerId === numericId ? null : s.editingTextLayerId
                };
            });
            const engine = EditorEngine.getInstance();
            engine.sendJSON({
                type: 'upsert_layer',
                origin: 'editor:toggle_layer_lock',
                layer: updatedLayer
            });
            get().markDirty();
        },

        deselectAllLayers: () => {
            set(() => ({ selectedLayerIds: [] }));
        },

        toggleLayerSelection: (id: string, isShiftClick: boolean, isCtrlClick: boolean) => {
            const { layers, lastSelectedLayerId } = get();
            const selectedLayer = layers.get(Number.parseInt(id, 10));
            if (!selectedLayer) return;
            if (selectedLayer.config.locked && (isShiftClick || isCtrlClick)) return;

            const isUnlockedLayerId = (layerId: string) => {
                const layer = layers.get(Number.parseInt(layerId, 10));
                return Boolean(layer && !layer.config.locked);
            };
            const layersArray = Array.from(layers.values());
            if (isShiftClick && lastSelectedLayerId) {
                const lastIndex = layersArray.findIndex(
                    (l) => l.numericId.toString() === lastSelectedLayerId
                );
                const currentIndex = layersArray.findIndex((l) => l.numericId.toString() === id);
                const inBetween = layersArray.slice(
                    Math.min(lastIndex, currentIndex),
                    Math.max(lastIndex, currentIndex) + 1
                );
                set((s) => ({
                    selectedLayerIds: [
                        ...new Set([
                            ...s.selectedLayerIds.filter(isUnlockedLayerId),
                            ...inBetween
                                .filter((layer) => !layer.config.locked)
                                .map((layer) => layer.numericId.toString())
                        ])
                    ]
                }));
            } else if (isCtrlClick) {
                set((s) => {
                    const newSelection = s.selectedLayerIds.filter(isUnlockedLayerId);
                    const index = newSelection.indexOf(id);
                    if (index > -1) {
                        newSelection.splice(index, 1);
                    } else {
                        newSelection.push(id);
                    }
                    return { selectedLayerIds: newSelection };
                });
            } else {
                const newState: Partial<EditorState> = { selectedLayerIds: [id] };
                if (selectedLayer?.type === 'line') {
                    newState.strokeColor = selectedLayer.strokeColor;
                    newState.strokeDash = selectedLayer.strokeDash;
                    newState.strokeWidth = selectedLayer.strokeWidth;
                }
                if (selectedLayer?.type === 'shape') {
                    newState.strokeColor = selectedLayer.strokeColor;
                    newState.strokeDash = selectedLayer.strokeDash;
                    newState.strokeWidth = selectedLayer.strokeWidth;
                    newState.shapeFill = selectedLayer.fill;
                    if (selectedLayer.shape === 'rectangle') {
                        newState.rectangleCornerRadius = selectedLayer.cornerRadius ?? 0;
                    }
                }
                set(newState);
            }
            set({ lastSelectedLayerId: id });
        },

        copySelectedLayers: () => {
            const state = get();
            if (!state.projectId) return 0;
            const selectedLayers = state.selectedLayerIds
                .map((id) => Number.parseInt(id, 10))
                .filter((id) => Number.isFinite(id))
                .map((id) => state.layers.get(id))
                .filter((layer): layer is LayerWithEditorState => Boolean(layer));
            const copiedLayers = snapshotCopyableLayers(selectedLayers);
            if (copiedLayers.length === 0) return 0;

            set({
                layerClipboard: {
                    projectId: state.projectId,
                    layers: copiedLayers,
                    pasteCount: 0
                }
            });
            return copiedLayers.length;
        },

        copyLayer: (numericId: number) => {
            const state = get();
            if (!state.projectId) return false;
            const layer = state.layers.get(numericId);
            if (!layer) return false;
            const copiedLayers = snapshotCopyableLayers([layer]);
            if (copiedLayers.length === 0) return false;

            set({
                layerClipboard: {
                    projectId: state.projectId,
                    layers: copiedLayers,
                    pasteCount: 0
                }
            });
            return true;
        },

        pasteLayers: () => {
            const state = get();
            const clipboard = state.layerClipboard;
            if (!state.projectId || !clipboard || clipboard.projectId !== state.projectId)
                return [];

            const pasteCount = clipboard.pasteCount + 1;
            const pastedLayers = createPastedLayers(
                clipboard.layers,
                pasteCount,
                helpers.allocateId,
                helpers.allocateZIndex
            );
            if (pastedLayers.length === 0) return [];

            const selectedLayerIds = pastedLayers.map((layer) => layer.numericId.toString());
            set((current) => {
                const layers = new Map(current.layers);
                for (const layer of pastedLayers) layers.set(layer.numericId, layer);
                return {
                    layers,
                    selectedLayerIds,
                    lastSelectedLayerId: selectedLayerIds.at(-1) ?? null,
                    editingTextLayerId: null,
                    layerClipboard: { ...clipboard, pasteCount }
                };
            });

            const engine = EditorEngine.getInstance();
            for (const layer of pastedLayers) {
                engine.createLayer('editor:paste_layers', layer);
            }
            get().markDirty();
            return selectedLayerIds;
        },

        deleteSelectedLayer: () => {
            const { layers, selectedLayerIds } = get();
            if (!selectedLayerIds.length) return;
            const deletableIds = resolveSelectedLayers(layers, selectedLayerIds).map(
                (layer) => layer.numericId
            );
            if (!deletableIds.length) return;
            const engine = EditorEngine.getInstance();
            for (const numericId of deletableIds) {
                cancelInfluenceSend(numericId);
                engine.sendJSON({ type: 'delete_layer', numericId });
            }
            const deletedSet = new Set(deletableIds);
            set((s) => {
                const newLayers = new Map(s.layers);
                for (const numericId of deletedSet) newLayers.delete(numericId);
                return {
                    layers: newLayers,
                    selectedLayerIds: s.selectedLayerIds.filter(
                        (id) => !deletedSet.has(parseInt(id))
                    )
                };
            });
            get().markDirty();
        },

        bringToFront: () => {
            const s = get();
            applyLayerUpdates(
                computeBringToFrontUpdates(
                    s.layers.values(),
                    toNumericIds(s.selectedLayerIds).filter(
                        (id) => !s.layers.get(id)?.config.locked
                    ),
                    helpers.peekNextZIndex()
                ),
                'editor:bring_to_front'
            );
        },

        sendToBack: () => {
            const s = get();
            applyLayerUpdates(
                computeSendToBackUpdates(
                    s.layers.values(),
                    toNumericIds(s.selectedLayerIds).filter(
                        (id) => !s.layers.get(id)?.config.locked
                    )
                ),
                'editor:send_to_back'
            );
        },

        alignSelectedLayers: (
            mode: 'left' | 'right' | 'top' | 'bottom' | 'center-horizontal' | 'center-vertical'
        ) => {
            const engine = EditorEngine.getInstance();
            const s = get();
            const selectedNumericIds = s.selectedLayerIds
                .map((id) => Number.parseInt(id, 10))
                .filter((id) => Number.isFinite(id))
                .map((id) => Number(id));
            if (selectedNumericIds.length < 2) return;

            const selectedLayers = selectedNumericIds
                .map((id) => s.layers.get(id))
                .filter((layer): layer is LayerWithEditorState => Boolean(layer));
            if (selectedLayers.length < 2) return;

            const boxes = selectedLayers.map((layer) => {
                const width = Math.max(
                    MIN_LAYER_DIMENSION,
                    Math.abs(layer.config.width * layer.config.scaleX)
                );
                const height = Math.max(
                    MIN_LAYER_DIMENSION,
                    Math.abs(layer.config.height * layer.config.scaleY)
                );
                const left = layer.config.cx - width / 2;
                const right = layer.config.cx + width / 2;
                const top = layer.config.cy - height / 2;
                const bottom = layer.config.cy + height / 2;
                return { layer, width, height, left, right, top, bottom };
            });

            const groupLeft = Math.min(...boxes.map((box) => box.left));
            const groupRight = Math.max(...boxes.map((box) => box.right));
            const groupTop = Math.min(...boxes.map((box) => box.top));
            const groupBottom = Math.max(...boxes.map((box) => box.bottom));
            const groupCenterX = (groupLeft + groupRight) / 2;
            const groupCenterY = (groupTop + groupBottom) / 2;

            const newLayers = new Map(s.layers);
            const updatedLayers: LayerWithEditorState[] = [];

            for (const box of boxes) {
                if (box.layer.config.locked) continue;
                let newCx = box.layer.config.cx;
                let newCy = box.layer.config.cy;

                if (mode === 'left') {
                    newCx = groupLeft + box.width / 2;
                } else if (mode === 'right') {
                    newCx = groupRight - box.width / 2;
                } else if (mode === 'center-horizontal') {
                    newCx = groupCenterX;
                } else if (mode === 'top') {
                    newCy = groupTop + box.height / 2;
                } else if (mode === 'bottom') {
                    newCy = groupBottom - box.height / 2;
                } else if (mode === 'center-vertical') {
                    newCy = groupCenterY;
                }

                if (newCx === box.layer.config.cx && newCy === box.layer.config.cy) continue;

                const updatedLayer: LayerWithEditorState = {
                    ...box.layer,
                    config: {
                        ...box.layer.config,
                        cx: Math.round(newCx),
                        cy: Math.round(newCy)
                    }
                };
                newLayers.set(updatedLayer.numericId, updatedLayer);
                updatedLayers.push(updatedLayer);
            }

            if (updatedLayers.length === 0) return;

            set({ layers: newLayers });
            for (const updatedLayer of updatedLayers) {
                engine.sendJSON({
                    type: 'upsert_layer',
                    origin: 'editor:align_selected_layers',
                    layer: updatedLayer
                });
            }
            get().markDirty();
        },

        addTextLayer: () => {
            const { allocateId, allocateZIndex, insertionCenter, insertionViewport } = get();
            const numericId = allocateId();
            const zIndex = allocateZIndex();
            const fitted = fitSizeToViewport(
                TEXT_DEFAULT_LAYER_WIDTH_PX,
                TEXT_DEFAULT_LAYER_HEIGHT_PX,
                insertionViewport.width,
                insertionViewport.height
            );

            const newLayer: LayerWithEditorState = {
                numericId,
                type: 'text',
                config: {
                    cx: insertionCenter.x,
                    cy: insertionCenter.y,
                    width: fitted.width,
                    height: fitted.height,
                    rotation: 0,
                    scaleX: 1,
                    scaleY: 1,
                    zIndex,
                    visible: true
                },
                textHtml: `<p><span style="font-size: ${TEXT_DEFAULT_FONT_SIZE_PX}px">New Text</span></p>`
            };

            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, newLayer);
                return { layers: newLayers, selectedLayerIds: [numericId.toString()] };
            });
            const engine = EditorEngine.getInstance();
            engine.createLayer('editor:add_text_layer', newLayer);
            get().markDirty();
        },

        addNetworkLayer: (input: Network) => {
            const network = NetworkSchema.parse(input);
            const { allocateId, allocateZIndex, insertionCenter, insertionViewport } = get();
            const numericId = allocateId();
            const fitted = fitSizeToViewport(
                NETWORK_WIDTH,
                NETWORK_HEIGHT,
                insertionViewport.width,
                insertionViewport.height
            );
            const layer: LayerWithEditorState = {
                numericId,
                type: 'graph',
                network,
                config: {
                    cx: insertionCenter.x,
                    cy: insertionCenter.y,
                    width: fitted.width,
                    height: fitted.height,
                    scaleX: 1,
                    scaleY: 1,
                    rotation: 0,
                    zIndex: allocateZIndex(),
                    visible: true
                }
            };
            set((s) => ({
                layers: new Map(s.layers).set(numericId, layer),
                selectedLayerIds: [String(numericId)]
            }));
            EditorEngine.getInstance().createLayer('editor:add_network_layer', layer);
            get().markDirty();
        },

        updateNetworkLayer: (numericId: number, input: Network) => {
            const current = get().layers.get(numericId);
            if (current?.type !== 'graph' || current.config.locked) return;
            cancelInfluenceSend(numericId);
            const layer = { ...current, network: NetworkSchema.parse(input) };
            set((s) => ({ layers: new Map(s.layers).set(numericId, layer) }));
            EditorEngine.getInstance().sendJSON({
                type: 'upsert_layer',
                origin: 'editor:update_network_layer',
                layer
            });
            get().markDirty();
        },

        updateNetworkInfluence: (numericId: number, input: NonNullable<Network['influence']>) => {
            const current = get().layers.get(numericId);
            if (current?.type !== 'graph' || current.config.locked || !current.network) return;
            const influence = NetworkInfluenceSchema.parse(input);
            if (JSON.stringify(current.network.influence) === JSON.stringify(influence)) return;
            const layer = { ...current, network: { ...current.network, influence } };
            set((s) => ({
                layers: new Map(s.layers).set(numericId, layer),
                saveStatus: s.saveStatus === 'saving' ? 'saving' : 'dirty'
            }));
            queueInfluenceSend(numericId, influence);
        },

        addMapLayer: () => {
            const { allocateId, allocateZIndex, insertionCenter, insertionViewport } = get();
            const numericId = allocateId();
            const zIndex = allocateZIndex();
            const fitted = fitSizeToViewport(
                300,
                200,
                insertionViewport.width,
                insertionViewport.height
            );

            const newLayer: LayerWithEditorState = {
                numericId,
                type: 'map',
                style: DEFAULT_MAP_STYLE_ID,
                config: {
                    cx: insertionCenter.x,
                    cy: insertionCenter.y,
                    width: fitted.width,
                    height: fitted.height,
                    rotation: 0,
                    scaleX: 1,
                    scaleY: 1,
                    zIndex,
                    visible: true
                },
                view: {
                    latitude: 51.4904999,
                    longitude: -0.017,
                    zoom: 14,
                    bearing: 0,
                    pitch: 0
                }
            };

            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, newLayer);
                return { layers: newLayers, selectedLayerIds: [numericId.toString()] };
            });
            const engine = EditorEngine.getInstance();
            engine.createLayer('editor:add_map_layer', newLayer);
            get().markDirty();
        },

        addWebLayer: () => {
            const { allocateId, allocateZIndex, insertionCenter, insertionViewport } = get();
            const numericId = allocateId();
            const zIndex = allocateZIndex();
            const fitted = fitSizeToViewport(
                800,
                600,
                insertionViewport.width,
                insertionViewport.height
            );

            const newLayer: LayerWithEditorState = {
                numericId,
                type: 'web',
                config: {
                    cx: insertionCenter.x,
                    cy: insertionCenter.y,
                    width: fitted.width,
                    height: fitted.height,
                    rotation: 0,
                    scaleX: 1,
                    scaleY: 1,
                    zIndex,
                    visible: true
                },
                url: '',
                proxy: false,
                scale: 1
            };

            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, newLayer);
                return { layers: newLayers, selectedLayerIds: [numericId.toString()] };
            });
            const engine = EditorEngine.getInstance();
            engine.createLayer('editor:add_web_layer', newLayer);
            get().markDirty();
        },

        addShapeLayer: (shape: 'rectangle' | 'oval') => {
            const {
                allocateId,
                allocateZIndex,
                strokeColor,
                strokeDash,
                strokeWidth,
                insertionCenter,
                insertionViewport
            } = get();
            const numericId = allocateId();
            const zIndex = allocateZIndex();
            const fitted = fitSizeToViewport(
                200,
                200,
                insertionViewport.width,
                insertionViewport.height
            );

            const newLayer: LayerWithEditorState = {
                numericId,
                type: 'shape',
                shape,
                config: {
                    cx: insertionCenter.x,
                    cy: insertionCenter.y,
                    width: fitted.width,
                    height: fitted.height,
                    rotation: 0,
                    scaleX: 1,
                    scaleY: 1,
                    zIndex,
                    visible: true
                },
                fill: 'transparent',
                strokeColor,
                strokeDash,
                strokeWidth,
                cornerRadius: shape === 'rectangle' ? get().rectangleCornerRadius : 0
            };

            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, newLayer);
                return { layers: newLayers, selectedLayerIds: [numericId.toString()] };
            });
            const engine = EditorEngine.getInstance();
            engine.createLayer('editor:add_shape_layer', newLayer);
            get().markDirty();
        },

        addBackgroundLayer: () => {
            const { layers, stageLayout } = get();
            // Singleton: if one already exists, do nothing (settings accessible via toolbar popover)
            const existing = Array.from(layers.values()).find((l) => l.type === 'background');
            if (existing) return;

            const numericId = helpers.allocateId();
            const wallW = stageLayout.columns * stageLayout.screenWidth;
            const wallH = stageLayout.rows * stageLayout.screenHeight;

            const newLayer: LayerWithEditorState = {
                numericId,
                type: 'background',
                config: {
                    cx: wallW / 2,
                    cy: wallH / 2,
                    width: wallW,
                    height: wallH,
                    rotation: 0,
                    scaleX: 1,
                    scaleY: 1,
                    zIndex: 0,
                    visible: true
                },
                backgroundType: 'i-pattern',
                backgroundColor: '#0a0a14',
                atmosphereColor: '#1a1a3a',
                motifColor1: '#2a1a4a',
                motifColor2: '#0a2a3a',
                noiseSeed: 0,
                speedFactor: 1
            };

            // Nothing may share or sit below the new floor — a deck reordered while
            // it had no background leaves its bottom layer at zIndex 0.
            const liftedLayers = computeBackgroundFloorUpdates(
                layers.values(),
                newLayer.config.zIndex
            );
            applyLayerUpdates([...liftedLayers, newLayer], 'editor:add_background_layer');
        },

        addLineLayer: (line: Array<number>) => {
            const { allocateId, allocateZIndex, strokeColor, strokeDash, strokeWidth } = get();
            const numericId = allocateId();
            const zIndex = allocateZIndex();

            let minX: number | null = null;
            let minY: number | null = null;
            let maxX: number | null = null;
            let maxY: number | null = null;
            for (let i = 0; i < line.length; i += 2) {
                const x = line[i];
                const y = line[i + 1];
                if (minX === null || minY === null || maxX === null || maxY === null) {
                    minX = x;
                    minY = y;
                    maxX = x;
                    maxY = y;
                }
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
            if (minX === null || minY === null || maxX === null || maxY === null) return null;
            const rawWidth = maxX - minX;
            const rawHeight = maxY - minY;
            const width = Math.max(MIN_LAYER_DIMENSION, Math.round(rawWidth));
            const height = Math.max(MIN_LAYER_DIMENSION, Math.round(rawHeight));
            const cx = Math.round(minX + rawWidth / 2);
            const cy = Math.round(minY + rawHeight / 2);

            const newLayer: LayerWithEditorState = {
                numericId,
                type: 'line',
                config: {
                    cx,
                    cy,
                    width,
                    height,
                    rotation: 0,
                    scaleX: 1,
                    scaleY: 1,
                    zIndex,
                    visible: true
                },
                line: line.map((p) => Math.round(p)),
                strokeColor,
                strokeWidth,
                strokeDash
            };
            set((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(numericId, newLayer);
                return { layers: newLayers, selectedLayerIds: [numericId.toString()] };
            });
            const engine = EditorEngine.getInstance();
            engine.createLayer('editor:add_line_layer', newLayer);
            get().markDirty();
        },

        commitLineErase: (numericId: number, linePaths: number[][]) => {
            const layer = get().layers.get(numericId);
            if (layer?.type !== 'line' || layer.config.locked) return;

            if (linePaths.length === 0) {
                get().removeLayer(numericId);
                return;
            }

            const bounds = getLineBounds(linePaths.flat());
            if (!bounds) return;

            const line = linePaths.reduce((longest, path) =>
                path.length > longest.length ? path : longest
            );
            applyLayerUpdates(
                [
                    {
                        ...layer,
                        config: {
                            ...layer.config,
                            cx: Math.round(bounds.cx),
                            cy: Math.round(bounds.cy),
                            width: Math.max(MIN_LAYER_DIMENSION, bounds.width),
                            height: Math.max(MIN_LAYER_DIMENSION, bounds.height)
                        },
                        line,
                        linePaths
                    }
                ],
                'editor:erase_line_layer'
            );
        },

        clearStage: () => {
            cancelAllInfluenceSends();
            const engine = EditorEngine.getInstance();
            engine.sendJSON({ type: 'clear_stage' });
            set((state) => ({
                layers: new Map(),
                selectedLayerIds: [],
                hoveredLayerId: null,
                placementEpoch: state.placementEpoch + 1
            }));
            get().markDirty();
        },

        reboot: () => {
            const engine = EditorEngine.getInstance();
            engine.sendJSON({ type: 'reboot' });
            set({ selectedLayerIds: [] });
        },

        reorderLayers: (layers: LayerWithEditorState[]) => {
            const engine = EditorEngine.getInstance();
            const updatedLayers = layers.map((layer, index) => ({
                ...layer,
                config: { ...layer.config, zIndex: index }
            }));

            set({ layers: new Map(updatedLayers.map((l) => [l.numericId, l])) });

            updatedLayers.forEach((layer) => {
                engine.sendJSON({
                    type: 'upsert_layer',
                    origin: 'editor:reorder_layers',
                    layer
                });
            });
            get().markDirty();
        }
    };
}
