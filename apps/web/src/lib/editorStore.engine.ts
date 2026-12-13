import type { StoreApi } from 'zustand';

import { projectAssetsQueryOptions } from '../server/projects.queries';
import { PUBLIC_ASSET_PROJECT_ID } from './constants';
import { EditorEngine } from './editorEngine';
import type { EditorState } from './editorStore.types';
import { getBrowserQueryClient } from './queryClient';

/**
 * Wire the EditorEngine WebSocket events into the Zustand store.
 * Returns a cleanup function (call on HMR dispose).
 */
export function wireEngineSubscriptions(store: StoreApi<EditorState>): () => void {
    const engine = EditorEngine.getInstance();

    let indexCommit: string | undefined,
        indexRevision = -1;
    const unsubJson = engine.subscribeToJson((data) => {
        const s = store.getState();
        if (data.type === 'hydrate') {
            if (data.layout) store.setState({ stageLayout: data.layout });
            s.hydrate(data.layers);
        } else if (data.type === 'project_context') {
            // Server-owned: the palette is never edited locally, only replaced.
            store.setState({ recentColours: data.recentColours });
        } else if (data.type === 'upsert_layer') {
            s.upsertLayer(data.layer);
            // The gateway already dirtied the scope. Avoid echoing stage_dirty back.
            if (data.origin === 'editor:transform_undo' || data.origin === 'editor:transform_redo')
                store.setState({ saveStatus: 'dirty' });
        } else if (data.type === 'delete_layer') {
            store.setState((st) => {
                const newLayers = new Map(st.layers);
                newLayers.delete(data.numericId);
                return {
                    layers: newLayers,
                    selectedLayerIds: st.selectedLayerIds.filter(
                        (id) => id !== data.numericId.toString()
                    )
                };
            });
        } else if (data.type === 'processing_progress') {
            s.updateProgress(data.numericId, data.progress);
        } else if (data.type === 'slides_updated') {
            if (data.commitId === s.commitId) {
                if (indexCommit !== data.commitId) {
                    indexRevision = -1;
                    indexCommit = data.commitId;
                }
                if (data.revision !== undefined) {
                    if (data.revision < indexRevision) return;
                    indexRevision = data.revision;
                }
                s.setSlides(
                    data.slides.map((sl: { id: string; order: number; name: string }) => ({
                        id: sl.id,
                        order: sl.order,
                        name: sl.name
                    }))
                );
            }
        } else if (data.type === 'asset_added') {
            const projectId = s.projectId;
            if (
                projectId &&
                (data.projectId === projectId ||
                    (data.projectId === PUBLIC_ASSET_PROJECT_ID && data.asset.deepZoom))
            ) {
                const queryClient = getBrowserQueryClient();
                queryClient.invalidateQueries({
                    queryKey: projectAssetsQueryOptions(projectId).queryKey
                });
            }
        } else if (data.type === 'wall_node_count') {
            store.setState((st) => {
                const next: Partial<EditorState> = {
                    wallNodeCounts: { ...st.wallNodeCounts, [data.wallId]: data.connectedNodes }
                };
                if (st.boundWallId === data.wallId && data.connectedNodes <= 0) {
                    next.boundWallId = null;
                    engine.boundWallId = null;
                }
                return next;
            });
        } else if (data.type === 'wall_binding_status') {
            const state = store.getState();
            const currentlyBound = state.boundWallId;
            const matchesCurrentScope =
                data.bound &&
                data.projectId === state.projectId &&
                data.commitId === state.commitId &&
                data.slideId === state.activeSlideId;
            const isOwnBinding = matchesCurrentScope && data.boundSource === 'live';

            if (isOwnBinding) {
                store.setState({ boundWallId: data.wallId });
                engine.boundWallId = data.wallId;
            } else if (currentlyBound === data.wallId) {
                store.setState({ boundWallId: null });
                engine.boundWallId = null;
            }
        }
    });

    const unsubStatus = engine.onConnectionStatusChange((status) => {
        store.setState({ connectionStatus: status });
        const projectId = store.getState().projectId;
        if (status === 'connected' && projectId)
            void getBrowserQueryClient().invalidateQueries({
                queryKey: projectAssetsQueryOptions(projectId).queryKey
            });
    });

    const unsubSave = engine.subscribeToSaveResponse((data) => {
        if (store.getState().saveStatus !== 'saving') return;
        if (data.success) {
            store.setState({ saveStatus: 'saved' });
            setTimeout(() => {
                if (store.getState().saveStatus === 'saved') {
                    store.setState({ saveStatus: 'idle' });
                }
            }, 2000);
        } else {
            console.error('Save failed:', data.error);
            store.setState({ saveStatus: 'error' });
            setTimeout(() => {
                if (store.getState().saveStatus === 'error') {
                    store.setState({ saveStatus: 'dirty' });
                }
            }, 3000);
        }
    });

    return () => {
        unsubJson();
        unsubStatus();
        unsubSave();
    };
}
