import { DEFAULT_STAGE_LAYOUT } from '@repo/db/schema';
import { Throttler, throttle } from '@tanstack/pacer';
import { toast } from 'sonner';
import { create } from 'zustand';

import { EditorEngine } from './editorEngine';
import { wireEngineSubscriptions } from './editorStore.engine';
import { createLayerSlice } from './editorStore.layers';
import { createProjectSlice } from './editorStore.project';
import { createSlideSlice } from './editorStore.slides';
import type { EditorState, SliceHelpers } from './editorStore.types';
import { createUiSlice } from './editorStore.ui';
import { ERASER_DEFAULT_WIDTH } from './eraser';
import type { ConnectionStatus } from './reconnectingWs';

export type { EditorState };
export type EditorStateCreator = ReturnType<ReturnType<typeof create<EditorState>>>;

// ── Module-level allocator state ─────────────────────────────────────────────

let _nextId = 1;
const reserved = new Set<number>();
let _nextZIndex = 10;

// ── Store creation ────────────────────────────────────────────────────────────

export const useEditorStore =
    typeof window !== 'undefined' && window.__EDITOR_STORE__
        ? window.__EDITOR_STORE__
        : create<EditorState>()((set, get) => {
              /** Throttled layer broadcast — one instance, shared across all slices */
              const sendLayerUpdate = throttle(
                  (layer: Parameters<SliceHelpers['sendLayerUpdate']>[0], origin: string) => {
                      const engine = EditorEngine.getInstance();
                      engine.sendJSON({ type: 'upsert_layer', origin, layer });
                  },
                  { wait: 100 }
              );

              // Map gestures update the editor every frame, but wall maps should
              // only receive the latest complete camera at a bounded rate.
              const sendMapViewUpdate = new Throttler(
                  (numericId: number, scopeKey: string) => {
                      const state = get();
                      if (
                          `${state.projectId}/${state.commitId}/${state.activeSlideId}` !== scopeKey
                      )
                          return;
                      const layer = state.layers.get(numericId);
                      if (layer?.type !== 'map') return;
                      EditorEngine.getInstance().sendJSON({
                          type: 'upsert_layer',
                          origin: 'editor:map_view',
                          layer
                      });
                  },
                  { wait: 100 }
              );
              let queuedMapKey: string | null = null;
              const queueMapLayerUpdate = (numericId: number) => {
                  const state = get();
                  const scopeKey = `${state.projectId}/${state.commitId}/${state.activeSlideId}`;
                  const nextKey = `${scopeKey}/${numericId}`;
                  if (queuedMapKey && queuedMapKey !== nextKey) sendMapViewUpdate.flush();
                  queuedMapKey = nextKey;
                  sendMapViewUpdate.maybeExecute(numericId, scopeKey);
              };

              /** Broadcast slide metadata — needs get() for commitId */
              function broadcastSlides(
                  slides: Parameters<SliceHelpers['broadcastSlides']>[0],
                  createSlideId?: string,
                  renameId?: string,
                  binding?: Parameters<SliceHelpers['broadcastSlides']>[3]
              ) {
                  const engine = EditorEngine.getInstance();
                  const commitId = get().commitId;
                  if (!commitId) return;
                  toast.dismiss('slide-list-save');
                  engine.slideUpdates.send(
                      {
                          type: 'update_slides',
                          intent: {
                              names: renameId ? [renameId] : [],
                              order:
                                  !binding &&
                                  !renameId &&
                                  (!createSlideId ||
                                      !!slides.find((s) => s.id === createSlideId)?.program),
                              bindings: binding ? [binding] : undefined
                          },
                          createSlideId,
                          commitId,
                          slides
                      },
                      (message) => engine.sendJSON(message),
                      (retry) => {
                          toast.error(
                              'Slide list changes were not confirmed. Retry or reload to check the saved list.',
                              {
                                  id: 'slide-list-save',
                                  duration: Infinity,
                                  action: { label: 'Retry', onClick: retry }
                              }
                          );
                      },
                      () => get().commitId === commitId && get().slides === slides
                  );
              }

              const helpers: SliceHelpers = {
                  sendLayerUpdate,
                  queueMapLayerUpdate,
                  flushMapViewUpdate: () => sendMapViewUpdate.flush(),
                  broadcastSlides,
                  allocateId: () => {
                      // Keep motion packets uint16-compatible. Editors sharing a hydration must
                      // not all propose the same next ID when adding layers concurrently.
                      const layers = get().layers;
                      const start = crypto.getRandomValues(new Uint16Array(1))[0];
                      for (let i = 0; i < 65535; i++) {
                          const id = 1 + ((start + i) % 65535);
                          if (
                              !layers.has(id) &&
                              !reserved.has(id) &&
                              !EditorEngine.getInstance().addressReserved(id)
                          ) {
                              reserved.add(id);
                              return id;
                          }
                      }
                      throw Error('No free layer addresses on this slide');
                  },
                  allocateZIndex: () => _nextZIndex++,
                  setNextId: (n) => {
                      _nextId = n;
                      reserved.clear();
                  },
                  setNextZIndex: (n) => {
                      _nextZIndex = n;
                  },
                  peekNextId: () => _nextId,
                  peekNextZIndex: () => _nextZIndex
              };

              return {
                  // ── Initial state ──
                  projectId: null,
                  projectName: null,
                  stageId: null,
                  stageName: null,
                  stageLayout: { ...DEFAULT_STAGE_LAYOUT },
                  stageSnapGrid: undefined,
                  parentSaveMessage: null,
                  layers: new Map(),
                  selectedLayerIds: [],
                  hoveredLayerId: null,
                  layerClipboard: null,
                  slides: [],
                  activeSlideId: null,
                  selectedSlides: [],
                  lastSelectedSlide: null,
                  lastSelectedLayerId: null,
                  showSpacePreview: false,
                  showGrid: true,
                  isDrawing: false,
                  isErasing: false,
                  placing: null,
                  eraserWidth: ERASER_DEFAULT_WIDTH,
                  isSnapping: false,
                  strokeColor: '#ff0000',
                  strokeWidth: 10,
                  strokeDash: [],
                  shapeFill: '#ff0000',
                  recentColours: [],
                  shapeStroke: '#000000',
                  rectangleCornerRadius: 0,
                  editingTextLayerId: null,
                  inspectorTab: 'slide',
                  boundWallId: null,
                  connectionStatus: 'connecting' as ConnectionStatus,
                  commitId: null,
                  loading: true,
                  placementEpoch: 0,
                  saveStatus: 'idle',
                  headCommitId: null,
                  insertionCenter: {
                      x: (DEFAULT_STAGE_LAYOUT.columns * DEFAULT_STAGE_LAYOUT.screenWidth) / 2,
                      y: (DEFAULT_STAGE_LAYOUT.rows * DEFAULT_STAGE_LAYOUT.screenHeight) / 2
                  },
                  insertionViewport: {
                      width: DEFAULT_STAGE_LAYOUT.screenWidth,
                      height: DEFAULT_STAGE_LAYOUT.screenHeight
                  },
                  flushMapViewUpdate: helpers.flushMapViewUpdate,
                  queueMapLayerUpdate,

                  // ── Slices ──
                  ...createProjectSlice(set, get, helpers),
                  ...createLayerSlice(set, get, helpers),
                  ...createSlideSlice(set, get, helpers),
                  ...createUiSlice(set, get, helpers)
              };
          });

if (typeof window !== 'undefined') window.__EDITOR_STORE__ = useEditorStore;

// ── Engine subscriptions ──────────────────────────────────────────────────────

let unsubEngine = () => {};

if (typeof window !== 'undefined') {
    unsubEngine = wireEngineSubscriptions(useEditorStore);
}

// ── HMR ──────────────────────────────────────────────────────────────────────

if (import.meta.hot) {
    import.meta.hot.accept();
    import.meta.hot.dispose((data) => {
        unsubEngine();
        data.editorState = useEditorStore.getState();
        data._nextId = _nextId;
        data._nextZIndex = _nextZIndex;
    });
    if (import.meta.hot.data.editorState) {
        try {
            useEditorStore.setState(import.meta.hot.data.editorState);
            _nextId = import.meta.hot.data._nextId ?? _nextId;
            _nextZIndex = import.meta.hot.data._nextZIndex ?? _nextZIndex;
        } catch (e) {
            console.error('[HMR]: Failed to rehydrate the store:', e);
        }
    }
}
