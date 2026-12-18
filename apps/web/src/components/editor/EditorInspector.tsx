import {
    AlignBottomSimpleIcon,
    AlignCenterHorizontalSimpleIcon,
    AlignCenterVerticalSimpleIcon,
    AlignLeftSimpleIcon,
    AlignRightSimpleIcon,
    AlignTopSimpleIcon,
    ArrowLineDownIcon,
    ArrowLineUpIcon,
    PencilSimpleIcon,
    TrashIcon,
    XIcon
} from '@phosphor-icons/react';
import { useAuth } from '@repo/auth/tanstack/hooks';
import { Button } from '@repo/ui/components/button';
import { Input } from '@repo/ui/components/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@repo/ui/components/tabs';
import { TipButton } from '@repo/ui/components/tip-button';
import { TooltipProvider } from '@repo/ui/components/tooltip';
import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import type { InspectorTab } from '~/lib/editorStore.types';
import { layerKind, layerName } from '~/lib/layerNames';
import type { LayerWithEditorState } from '~/lib/types';

import { AssetLibraryPanel } from '../AssetLibraryPanel';
import { FilterPanel } from '../FilterPanel';
import { LayerIcon } from '../LayerItem';
import { LayerList } from '../LayerList';
import { ParametersPanel } from '../ParametersPanel';
import { PlaybackControls } from '../PlaybackControls';
import { VideoScrubber } from '../VideoScrubber';
import { WebLayerPanel } from '../WebLayerPanel';
import { AppearanceFields, Row } from './AppearanceFields';
import { ReplaceMedia } from './ReplaceMedia';
import { SelectionTagButton, useSelectionTag } from './SelectionTag';
import { SlideBackground } from './SlideBackground';
import { SnapGridFields } from './SnapGridFields';

const TABS: [InspectorTab, string][] = [
    ['element', 'Element'],
    ['slide', 'Slide'],
    ['layers', 'Layers'],
    ['media', 'Media']
];

/**
 * The inspector beside the canvas (prototype `VK.inspector`): Element (what is selected), Slide
 * (title, its one background, snap grid), Layers and Media. Selecting something opens
 * Element; clearing the selection goes back to Slide.
 */
export function EditorInspector({
    projectId,
    onClose
}: {
    projectId: string;
    /** Given when the inspector floats over the canvas on narrow screens. */
    onClose?: () => void;
}) {
    const tab = useEditorStore((s) => s.inspectorTab);
    const selected = useEditorStore((s) => s.selectedLayerIds.length > 0);

    useEffect(() => {
        const { inspectorTab, setInspectorTab } = useEditorStore.getState();
        if (selected && inspectorTab === 'slide') setInspectorTab('element');
        if (!selected && inspectorTab === 'element') setInspectorTab('slide');
    }, [selected]);

    return (
        <TooltipProvider>
            <aside aria-label="Inspector" className="flex h-full min-h-0 flex-col bg-panel">
                <Tabs
                    value={tab}
                    onValueChange={(v) =>
                        useEditorStore.getState().setInspectorTab(v as InspectorTab)
                    }
                    className="flex min-h-0 flex-1 flex-col gap-0"
                >
                    <div className="flex shrink-0 items-center border-b border-line pr-2">
                        <TabsList className="min-w-0 flex-1 gap-5 px-4">
                            {TABS.map(([value, label]) => (
                                <TabsTrigger key={value} value={value}>
                                    {label}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                        {onClose && (
                            <TipButton tip="Close inspector" onClick={onClose}>
                                <XIcon />
                            </TipButton>
                        )}
                    </div>
                    <TabsContent value="element" className="min-h-0 overflow-y-auto p-4">
                        <ElementPane projectId={projectId} />
                    </TabsContent>
                    <TabsContent value="slide" className="min-h-0 overflow-y-auto p-4">
                        <SlidePane projectId={projectId} />
                    </TabsContent>
                    <TabsContent value="layers" className="min-h-0 overflow-y-auto p-2">
                        <LayerList />
                    </TabsContent>
                    <TabsContent value="media" className="min-h-0 overflow-hidden">
                        <AssetLibraryPanel projectId={projectId} />
                    </TabsContent>
                </Tabs>
            </aside>
        </TooltipProvider>
    );
}

const ALIGN = [
    ['left', 'Align left edges', AlignLeftSimpleIcon],
    ['center-horizontal', 'Align centres across', AlignCenterHorizontalSimpleIcon],
    ['right', 'Align right edges', AlignRightSimpleIcon],
    ['top', 'Align top edges', AlignTopSimpleIcon],
    ['center-vertical', 'Align middles', AlignCenterVerticalSimpleIcon],
    ['bottom', 'Align bottom edges', AlignBottomSimpleIcon]
] as const;

function Arrange() {
    const s = useEditorStore.getState;
    return (
        <Row label="Arrange">
            <div role="group" aria-label="Arrange" className="flex gap-1">
                <TipButton
                    tip="Bring to front"
                    aria-label="Bring to front"
                    onClick={() => s().bringToFront()}
                >
                    <ArrowLineUpIcon />
                </TipButton>
                <TipButton
                    tip="Send to back"
                    aria-label="Send to back"
                    onClick={() => s().sendToBack()}
                >
                    <ArrowLineDownIcon />
                </TipButton>
            </div>
        </Row>
    );
}

function ElementPane({ projectId }: { projectId: string }) {
    const { user } = useAuth();
    const ids = useEditorStore(useShallow((s) => s.selectedLayerIds));
    const layer = useEditorStore((s) =>
        s.selectedLayerIds.length === 1
            ? (s.layers.get(parseInt(s.selectedLayerIds[0])) ?? null)
            : null
    );
    const s = useEditorStore.getState;
    const engine = typeof window === 'undefined' ? null : EditorEngine.getInstance();

    if (!ids.length)
        return (
            <p className="text-text-2">
                Nothing selected. Click an element on the slide, or add one from the tool row.
            </p>
        );

    if (ids.length > 1)
        return (
            <div className="flex flex-col gap-4">
                <h2 className="font-semibold">{ids.length} selected</h2>
                <div className="flex flex-col gap-1">
                    <Row label="Align">
                        <div
                            role="group"
                            aria-label="Align selected"
                            className="flex flex-wrap gap-1"
                        >
                            {ALIGN.map(([mode, label, Icon]) => (
                                <TipButton
                                    key={mode}
                                    tip={label}
                                    aria-label={label}
                                    onClick={() => s().alignSelectedLayers(mode)}
                                >
                                    <Icon />
                                </TipButton>
                            ))}
                        </div>
                    </Row>
                    <Arrange />
                </div>
                <DeleteButton label={`Delete ${ids.length} elements`} />
            </div>
        );

    if (!layer) return null;
    const isLocked = !!layer.config.locked;
    return (
        <div className="flex flex-col gap-4">
            <div className="flex min-w-0 items-center gap-2">
                <LayerIcon layer={layer} />
                <h2 className="min-w-0 truncate font-semibold">{layerName(layer)}</h2>
                <span className="shrink-0 text-text-2">{layerKind(layer)}</span>
            </div>
            <InspectorTag layer={layer} projectId={projectId} />
            {isLocked && <p className="text-text-2">Locked. Unlock it in Layers to change it.</p>}
            {(layer.type === 'image' || layer.type === 'video') && !layer.isUploading && (
                <ReplaceMedia
                    projectId={projectId}
                    numericId={layer.numericId}
                    kind={layer.type}
                    disabled={isLocked}
                />
            )}
            {layer.type === 'text' && (
                <Button
                    variant="outline"
                    className="self-start"
                    disabled={isLocked}
                    onClick={() => s().startTextEditing(layer.numericId)}
                >
                    <PencilSimpleIcon /> Edit text
                </Button>
            )}
            {(layer.type === 'shape' || layer.type === 'line') && (
                <AppearanceFields
                    fill={layer.type === 'shape'}
                    cornerRadius={layer.type === 'shape' && layer.shape === 'rectangle'}
                />
            )}
            {layer.type === 'web' && (
                <WebLayerPanel
                    activeLayer={layer as Extract<LayerWithEditorState, { type: 'web' }>}
                    projectId={projectId}
                />
            )}
            {layer.type === 'video' && !layer.isUploading && engine && (
                <div className="flex flex-col gap-2" role="group" aria-label="Playback">
                    <PlaybackControls key={`pc_${layer.numericId}`} layer={layer} engine={engine} />
                    <VideoScrubber key={`vs_${layer.numericId}`} layer={layer} engine={engine} />
                </div>
            )}
            {user?.role === 'admin' && (
                <Row label="Filters">
                    <FilterPanel activeLayer={layer} />
                </Row>
            )}
            <div className="flex flex-col gap-1">
                <Arrange />
            </div>
            <ParametersPanel />
            <DeleteButton label="Delete element" />
        </div>
    );
}

/** The selection tag's file link, reachable by keyboard here (decision 85). */
function InspectorTag({ layer, projectId }: { layer: LayerWithEditorState; projectId: string }) {
    const branch = useEditorStore((s) => s.workspaceBranch);
    const content = useSelectionTag(
        layer,
        projectId,
        branch ? projectId + ':' + branch : projectId
    );
    if (content.kind === 'name') return null;
    return <SelectionTagButton content={content} projectId={projectId} className="self-start" />;
}

function DeleteButton({ label }: { label: string }) {
    return (
        <Button
            variant="ghost"
            className="self-start text-err hover:text-err"
            onClick={() => useEditorStore.getState().deleteSelectedLayer()}
        >
            <TrashIcon /> {label}
        </Button>
    );
}

function SlidePane({ projectId }: { projectId: string }) {
    const { slide, n, of } = useEditorStore(
        useShallow((s) => {
            const sorted = [...s.slides].sort((a, b) => a.order - b.order);
            const i = sorted.findIndex((x) => x.id === s.activeSlideId);
            return { slide: sorted[i], n: i + 1, of: sorted.length };
        })
    );
    const [title, setTitle] = useState(slide?.name ?? '');
    const [editing, setEditing] = useState(false);
    if (!editing && slide && title !== slide.name) setTitle(slide.name);
    if (!slide) return null;
    const s = useEditorStore.getState;
    const commitTitle = () => {
        setEditing(false);
        const next = title.trim();
        if (next && next !== slide.name) s().renameSlide(slide.id, next);
        else setTitle(slide.name);
    };

    return (
        <div className="flex flex-col gap-5">
            <h2 className="font-semibold">
                Slide {n} <span className="font-normal text-text-2">of {of}</span>
            </h2>
            <Row label="Title">
                <Input
                    aria-label="Slide title"
                    value={title}
                    onFocus={() => setEditing(true)}
                    onChange={(e) => setTitle(e.target.value)}
                    onBlur={commitTitle}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') e.currentTarget.blur();
                        if (e.key === 'Escape') {
                            setTitle(slide.name);
                            setEditing(false);
                            e.currentTarget.blur();
                        }
                    }}
                />
            </Row>
            <SlideBackground key={slide.id} projectId={projectId} slide={slide} />
            <SnapGridFields projectId={projectId} />
        </div>
    );
}
