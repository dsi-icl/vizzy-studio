import { ArrowsOutLineHorizontalIcon, CaretRightIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { SegmentedControl, SegmentedControlItem } from '@repo/ui/components/segmented-control';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { Switch } from '@repo/ui/components/switch';
import { preferences } from '@repo/ui/lib/browser-storage';
import { Throttler } from '@tanstack/pacer';
import { useCallback, useRef, useState } from 'react';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import { fitSizeToWallWidth } from '~/lib/fitSizeToViewport';
import {
    DEFAULT_MAP_STYLE_ID,
    MAP_STYLE_OPTIONS,
    type LayerWithEditorState,
    type MapStyleId
} from '~/lib/types';

import { Row } from './editor/AppearanceFields';
import { NumberInput } from './editor/NumberInput';
import { MotionEditor } from './MotionEditor';

const PIXELS_KEY = 'editor-units-pixels';

type MapViewField = keyof Extract<LayerWithEditorState, { type: 'map' }>['view'];

/**
 * The selected element's own settings in the inspector: GIF synchronisation, motion, web page
 * zoom, the map view, and the Position disclosure in screens with pixels on demand (decision 76;
 * prototype `VK.inspector`). Locked elements show their values disabled.
 */
export function ParametersPanel() {
    const layers = useEditorStore((s) => s.layers);
    const selectedLayerIds = useEditorStore((s) => s.selectedLayerIds);
    const stageLayout = useEditorStore((s) => s.stageLayout);
    const markDirty = useEditorStore((s) => s.markDirty);

    const selectedLayer =
        selectedLayerIds.length === 1 ? (layers.get(parseInt(selectedLayerIds[0])) ?? null) : null;
    const isSelectedLayerLocked = Boolean(selectedLayer?.config.locked);
    const canFitToCanvasWidth =
        selectedLayer !== null &&
        selectedLayer.type !== 'line' &&
        selectedLayer.type !== 'background';

    const [pixels, setPixels] = useState(
        () => typeof window !== 'undefined' && preferences.getItem(PIXELS_KEY) === '1'
    );
    const showPixels = (on: boolean) => {
        preferences.setItem(PIXELS_KEY, on ? '1' : '0');
        setPixels(on);
    };

    const gesture = useRef<string | undefined>(undefined);
    const startGesture = () => {
        gesture.current = crypto.randomUUID();
    };
    const throttledWebUrlUpdate = useRef(
        new Throttler(
            (layer: LayerWithEditorState, gesture?: string) => {
                const engine = EditorEngine.getInstance();
                engine.sendJSON({
                    type: 'upsert_layer',
                    origin: 'editor:parameters_web_url',
                    gesture,
                    layer
                });
                markDirty();
            },
            { wait: 500 }
        )
    );
    const throttledConfigUpdate = useRef(
        new Throttler(
            (layer: LayerWithEditorState, gesture?: string) => {
                const engine = EditorEngine.getInstance();
                engine.sendJSON({
                    type: 'upsert_layer',
                    origin: 'editor:parameters',
                    gesture,
                    layer
                });
                markDirty();
            },
            { wait: 100 }
        )
    );

    const updateWebProperty = useCallback(
        (field: 'url' | 'scale', value: string | number) => {
            if (!selectedLayer || selectedLayer.config.locked || selectedLayer.type !== 'web')
                return;
            const updatedLayer = { ...selectedLayer, [field]: value };

            useEditorStore.setState((s) => {
                const newLayers = new Map(s.layers);
                newLayers.set(selectedLayer.numericId, updatedLayer);
                return { layers: newLayers };
            });

            throttledWebUrlUpdate.current.maybeExecute(updatedLayer, gesture.current);
        },
        [selectedLayer]
    );

    const updateConfig = useCallback(
        (patch: Partial<LayerWithEditorState['config']>) => {
            if (!selectedLayer || selectedLayer.config.locked) return;
            let updatedLayer: LayerWithEditorState | null = null;
            useEditorStore.setState((s) => {
                const current = s.layers.get(selectedLayer.numericId);
                if (!current || current.config.locked) return s;
                updatedLayer = {
                    ...current,
                    config: { ...current.config, ...patch }
                };
                const newLayers = new Map(s.layers);
                newLayers.set(selectedLayer.numericId, updatedLayer);
                return { layers: newLayers };
            });
            if (!updatedLayer) return;
            if (selectedLayer.type === 'map') {
                const store = useEditorStore.getState();
                store.queueMapLayerUpdate(selectedLayer.numericId);
                if (store.saveStatus !== 'dirty') store.markDirty();
            } else {
                throttledConfigUpdate.current.maybeExecute(updatedLayer, gesture.current);
            }
        },
        [selectedLayer]
    );

    const fitToCanvasWidth = useCallback(() => {
        if (!selectedLayer) return;
        const wallWidth = stageLayout.columns * stageLayout.screenWidth;
        const wallHeight = stageLayout.rows * stageLayout.screenHeight;
        const { width: sourceWidth, height: sourceHeight } = selectedLayer.config;
        if (sourceWidth <= 0 || sourceHeight <= 0) return;
        updateConfig({
            ...fitSizeToWallWidth(sourceWidth, sourceHeight, wallWidth, wallHeight),
            rotation: 0,
            scaleX: 1,
            scaleY: 1
        });
    }, [selectedLayer, stageLayout, updateConfig]);

    const updateMapView = useCallback(
        (field: MapViewField, value: number) => {
            if (!selectedLayer || selectedLayer.config.locked || selectedLayer.type !== 'map')
                return;
            useEditorStore.getState().updateMapView(selectedLayer.numericId, { [field]: value });
        },
        [selectedLayer]
    );

    const updateMapStyle = useCallback(
        (value: MapStyleId) => {
            if (!selectedLayer || selectedLayer.config.locked || selectedLayer.type !== 'map')
                return;
            let changed = false;
            useEditorStore.setState((s) => {
                const current = s.layers.get(selectedLayer.numericId);
                if (current?.type !== 'map' || current.config.locked || current.style === value)
                    return s;
                const newLayers = new Map(s.layers);
                newLayers.set(selectedLayer.numericId, { ...current, style: value });
                changed = true;
                return { layers: newLayers };
            });
            if (!changed) return;
            const store = useEditorStore.getState();
            store.queueMapLayerUpdate(selectedLayer.numericId);
            if (store.saveStatus !== 'dirty') store.markDirty();
        },
        [selectedLayer]
    );

    const selectedLeftX = selectedLayer
        ? selectedLayer.config.cx - selectedLayer.config.width / 2
        : null;
    const selectedTopY = selectedLayer
        ? selectedLayer.config.cy - selectedLayer.config.height / 2
        : null;

    if (!selectedLayer) return null;
    const { screenWidth: sw, screenHeight: sh } = stageLayout;
    const left = selectedLeftX ?? 0;
    const top = selectedTopY ?? 0;
    const { width, height } = selectedLayer.config;
    const one = { maximumFractionDigits: 2 };

    return (
        <div
            className="flex flex-col gap-1"
            onFocusCapture={startGesture}
            onPointerDownCapture={startGesture}
            onKeyDownCapture={(e) => {
                if (e.key.startsWith('Arrow') && !e.repeat) startGesture();
            }}
            onKeyUpCapture={(e) => {
                if (e.key === 'Enter') startGesture();
            }}
            onBlurCapture={() => {
                throttledConfigUpdate.current.flush();
                throttledWebUrlUpdate.current.flush();
                gesture.current = undefined;
            }}
        >
            {selectedLayer.type === 'image' &&
                !selectedLayer.deepZoom &&
                /\.(gif|apng|png)(?:$|[?#])/i.test(selectedLayer.url) && (
                    <Row label="Synchronise">
                        <Switch
                            aria-label="Synchronise GIF or animated PNG"
                            disabled={isSelectedLayerLocked}
                            checked={
                                selectedLayer.config.timedImage ??
                                /\.(gif|apng)(?:$|[?#])/i.test(selectedLayer.url)
                            }
                            onCheckedChange={(checked) => updateConfig({ timedImage: checked })}
                        />
                        <span className="text-text-2">Every screen on the same frame</span>
                    </Row>
                )}
            {selectedLayer.type === 'web' && !selectedLayer.url.startsWith('vizzy:') && (
                <Row label="Zoom">
                    <NumberInput
                        label="Zoom"
                        disabled={isSelectedLayerLocked}
                        step={0.1}
                        smallStep={0.01}
                        min={0.1}
                        value={selectedLayer.scale}
                        unit="×"
                        onChange={(v) => {
                            if (v > 0) updateWebProperty('scale', v);
                        }}
                    />
                </Row>
            )}
            {selectedLayer.type === 'map' && (
                <section aria-label="Map view" className="flex flex-col gap-1">
                    {(
                        [
                            ['latitude', 'Latitude', 0.1, 0.01, -85.0511, 85.0511, '°'],
                            ['longitude', 'Longitude', 0.1, 0.01, -180, 180, '°'],
                            ['zoom', 'Zoom', 0.25, 0.1, 0, 20, ''],
                            ['pitch', 'Pitch', 1, 0.25, 0, 80, '°'],
                            ['bearing', 'Bearing', 1, 0.25, 0, 360, '°']
                        ] as const
                    ).map(([field, label, step, small, min, max, unit]) => (
                        <Row key={field} label={label}>
                            <NumberInput
                                label={label}
                                disabled={isSelectedLayerLocked}
                                step={step}
                                smallStep={small}
                                min={min}
                                max={max}
                                unit={unit || undefined}
                                value={
                                    field === 'pitch'
                                        ? Math.max(0, Math.min(80, selectedLayer.view.pitch))
                                        : selectedLayer.view[field]
                                }
                                onChange={(v) => updateMapView(field, v)}
                            />
                        </Row>
                    ))}
                    <Row label="Style">
                        <Select
                            disabled={isSelectedLayerLocked}
                            value={selectedLayer.style ?? DEFAULT_MAP_STYLE_ID}
                            onValueChange={(value) => updateMapStyle(value as MapStyleId)}
                        >
                            <SelectTrigger aria-label="Map style" className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent align="start">
                                {MAP_STYLE_OPTIONS.map((option) => (
                                    <SelectItem key={option.value} value={option.value}>
                                        {option.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Row>
                </section>
            )}
            {(selectedLayer.type === 'text' || selectedLayer.type === 'shape') && (
                <MotionEditor
                    key={selectedLayer.numericId}
                    track={selectedLayer.config.motion}
                    disabled={!!selectedLayer.config.locked}
                    change={(value) => updateConfig({ motion: value })}
                />
            )}
            <details className="group mt-3 border-t border-line pt-3" open>
                <summary className="flex h-control cursor-pointer list-none items-center justify-between font-semibold">
                    Position
                    <CaretRightIcon className="size-4 transition-transform group-open:rotate-90" />
                </summary>
                <div className="flex flex-col gap-1 pt-1">
                    <Row label="Units">
                        <SegmentedControl
                            aria-label="Units"
                            value={[pixels ? 'px' : 'screens']}
                            onValueChange={([unit]) => unit && showPixels(unit === 'px')}
                        >
                            <SegmentedControlItem value="screens">Screens</SegmentedControlItem>
                            <SegmentedControlItem value="px">Pixels</SegmentedControlItem>
                        </SegmentedControl>
                    </Row>
                    {pixels ? (
                        <>
                            <Row label="X">
                                <NumberInput
                                    label="X, pixels"
                                    unit="px"
                                    disabled={isSelectedLayerLocked}
                                    value={left}
                                    onChange={(v) => updateConfig({ cx: v + width / 2 })}
                                />
                            </Row>
                            <Row label="Y">
                                <NumberInput
                                    label="Y, pixels"
                                    unit="px"
                                    disabled={isSelectedLayerLocked}
                                    value={top}
                                    onChange={(v) => updateConfig({ cy: v + height / 2 })}
                                />
                            </Row>
                            <Row label="Width">
                                <NumberInput
                                    label="Width, pixels"
                                    unit="px"
                                    disabled={isSelectedLayerLocked}
                                    value={width}
                                    onChange={(v) => updateConfig({ width: v })}
                                />
                            </Row>
                            <Row label="Height">
                                <NumberInput
                                    label="Height, pixels"
                                    unit="px"
                                    disabled={isSelectedLayerLocked}
                                    value={height}
                                    onChange={(v) => updateConfig({ height: v })}
                                />
                            </Row>
                        </>
                    ) : (
                        <>
                            <Row label="Column">
                                <NumberInput
                                    label="Column"
                                    disabled={isSelectedLayerLocked}
                                    step={1}
                                    smallStep={0.1}
                                    format={one}
                                    value={left / sw + 1}
                                    onChange={(v) => updateConfig({ cx: (v - 1) * sw + width / 2 })}
                                />
                            </Row>
                            <Row label="Row">
                                <NumberInput
                                    label="Row"
                                    disabled={isSelectedLayerLocked}
                                    step={1}
                                    smallStep={0.1}
                                    format={one}
                                    value={top / sh + 1}
                                    onChange={(v) =>
                                        updateConfig({ cy: (v - 1) * sh + height / 2 })
                                    }
                                />
                            </Row>
                            <Row label="Width">
                                <NumberInput
                                    label="Width, screens"
                                    unit="screens"
                                    disabled={isSelectedLayerLocked}
                                    step={0.1}
                                    smallStep={0.01}
                                    min={0.01}
                                    format={one}
                                    value={width / sw}
                                    onChange={(v) => updateConfig({ width: v * sw })}
                                />
                            </Row>
                            <Row label="Height">
                                <NumberInput
                                    label="Height, screens"
                                    unit="screens"
                                    disabled={isSelectedLayerLocked}
                                    step={0.1}
                                    smallStep={0.01}
                                    min={0.01}
                                    format={one}
                                    value={height / sh}
                                    onChange={(v) => updateConfig({ height: v * sh })}
                                />
                            </Row>
                        </>
                    )}
                    <Row label="Rotation">
                        <NumberInput
                            label="Rotation, degrees"
                            unit="°"
                            disabled={isSelectedLayerLocked}
                            value={selectedLayer.config.rotation}
                            onChange={(v) => updateConfig({ rotation: v })}
                        />
                    </Row>
                    {canFitToCanvasWidth && (
                        <Button
                            variant="outline"
                            className="mt-1 self-start"
                            disabled={isSelectedLayerLocked}
                            onClick={fitToCanvasWidth}
                        >
                            <ArrowsOutLineHorizontalIcon /> Fit to wall width
                        </Button>
                    )}
                </div>
            </details>
        </div>
    );
}
