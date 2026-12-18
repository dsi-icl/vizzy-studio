import { useEditorStore } from '~/lib/editorStore';

import { DraggableList } from './DraggableList';
import { LayerItem } from './LayerItem';

/** The Layers tab: front first, drag to reorder, double-click to bring a layer into view. */
export function LayerList() {
    const layers = useEditorStore((s) => s.layers);
    const selectedLayerIds = useEditorStore((s) => s.selectedLayerIds);
    const reorderLayers = useEditorStore((s) => s.reorderLayers);
    const toggleLayerSelection = useEditorStore((s) => s.toggleLayerSelection);
    const setHoveredLayerId = useEditorStore((s) => s.setHoveredLayerId);
    const stageLayout = useEditorStore((s) => s.stageLayout);

    const sortedLayers = Array.from(layers.values()).sort(
        (a, b) => b.config.zIndex - a.config.zIndex
    );
    // Background layer is managed via the toolbar popover — filter it from the list
    const displayLayers = sortedLayers.filter((l) => l.type !== 'background');
    const bgLayers = sortedLayers.filter((l) => l.type === 'background');

    const goToLayer = (layerId: string) => {
        const numericId = Number.parseInt(layerId, 10);
        if (!Number.isFinite(numericId)) return;
        const layer = layers.get(numericId);
        if (!layer) return;

        const slate = document.getElementById('slate');
        if (!(slate instanceof HTMLDivElement)) return;

        const logicalWidth = stageLayout.columns * stageLayout.screenWidth;
        const logicalHeight = stageLayout.rows * stageLayout.screenHeight;
        const scaleX = slate.scrollWidth / Math.max(1, logicalWidth);
        const scaleY = slate.scrollHeight / Math.max(1, logicalHeight);
        const targetLeft = layer.config.cx * scaleX - slate.clientWidth / 2;
        const targetTop = layer.config.cy * scaleY - slate.clientHeight / 2;
        const maxLeft = Math.max(0, slate.scrollWidth - slate.clientWidth);
        const maxTop = Math.max(0, slate.scrollHeight - slate.clientHeight);

        slate.scrollTo({
            left: Math.max(0, Math.min(maxLeft, targetLeft)),
            top: Math.max(0, Math.min(maxTop, targetTop)),
            behavior: 'smooth'
        });
    };

    if (!displayLayers.length)
        return (
            <p className="px-1 py-2 text-text-2">
                Nothing on this slide yet. Add text, a shape or media from the tool row.
            </p>
        );

    return (
        <div className="flex flex-col gap-0.5" aria-label="Layers, front first">
            <DraggableList
                items={displayLayers.map((layer) => ({
                    ...layer,
                    id: layer.numericId.toString()
                }))}
                selectedIds={selectedLayerIds}
                onReorder={(reorderedItems) => {
                    const newLayers = reorderedItems.map((item) => {
                        const existingLayer = layers.get(parseInt(item.id));
                        if (!existingLayer) {
                            throw new Error('Could not find existing layer');
                        }
                        return existingLayer;
                    });
                    // Preserve background layers at z-index 0 (prepend to z-ordered array)
                    reorderLayers([...bgLayers, ...newLayers.reverse()]);
                }}
                onSelect={toggleLayerSelection}
                onItemDoubleClick={(item) => goToLayer(item.id)}
                onItemHover={(item) => setHoveredLayerId(item?.id ?? null)}
                isItemDisabled={(item) => Boolean(item.config.locked)}
                itemRenderer={(layer, { isSelected }) => (
                    <LayerItem layer={layer} isSelected={isSelected} />
                )}
                overlayRenderer={(layer) => (
                    <LayerItem layer={layer} isSelected={selectedLayerIds.includes(layer.id)} />
                )}
                multiDragLabel={(count) => (
                    <div className="rounded-ctl border border-line bg-raised p-2 shadow-pop">
                        {count} layers
                    </div>
                )}
            />
        </div>
    );
}
