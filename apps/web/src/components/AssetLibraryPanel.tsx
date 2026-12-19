import { useCallback } from 'react';
import { toast } from 'sonner';

import { placeAssetInEditor } from '~/lib/editorMediaPlacement';
import { useEditorStore } from '~/lib/editorStore';
import { $deleteAsset } from '~/server/projects.fns';

import { AssetLibrary, type AssetLibraryAsset } from './AssetLibrary';

/**
 * The editor's Media tab (decision 65): click a file to place it in the middle of the view, drag
 * it onto the slide to place it there, upload here or from a phone, and delete a file, which also
 * removes it from this slide (STU-P-50).
 */
export function AssetLibraryPanel({ projectId }: { projectId: string }) {
    const addAssetAsLayer = useCallback(
        async (asset: AssetLibraryAsset) => {
            try {
                await placeAssetInEditor({
                    assetId: asset.id,
                    projectId,
                    origin: 'editor:asset_library'
                });
            } catch (error) {
                if (error instanceof Error && error.name === 'AbortError') return;
                toast.error(error instanceof Error ? error.message : 'Unable to add this asset');
            }
        },
        [projectId]
    );

    const deleteAsset = useCallback(async (asset: AssetLibraryAsset) => {
        if (asset.deepZoom) {
            await $deleteAsset({ data: { id: asset.id } });
            return;
        }
        const store = useEditorStore.getState();
        const assetUrl = asset.url;
        const prefixedUrl = `/api/assets/${assetUrl}`;
        for (const layer of store.layers.values()) {
            if (
                (layer.type === 'image' || layer.type === 'video') &&
                (layer.url === assetUrl || layer.url === prefixedUrl)
            ) {
                store.removeLayer(layer.numericId);
            }
        }
        await $deleteAsset({ data: { id: asset.id } });
    }, []);

    return (
        <AssetLibrary
            projectId={projectId}
            onSelectAsset={addAssetAsLayer}
            onDeleteAsset={deleteAsset}
        />
    );
}
