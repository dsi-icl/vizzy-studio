import type { StageLayout } from '@repo/db/schema';
import { useMemo } from 'react';
import { Ellipse, Layer, Rect, Stage } from 'react-konva';

import { KonvaBackgroundLayer } from '~/components/KonvaBackgroundLayer';
import { KonvaLineSegments } from '~/components/KonvaLineSegments';
import { ReadOnlyMediaLayer, ReadOnlyTextLayer } from '~/components/ReadOnlyLayers';
import { getStageGridLines } from '~/lib/editorHelpers';
import { migrateLegacyLayers, type LayerWithEditorState } from '~/lib/types';

/** A slide's layers drawn read-only on a Konva layer, in logical stage pixels. */
export function ReadOnlySlideLayer({
    layers,
    layout,
    grid = true
}: {
    layers: readonly unknown[];
    layout: StageLayout;
    grid?: boolean;
}) {
    const sortedLayers = useMemo(
        () =>
            migrateLegacyLayers(layers as LayerWithEditorState[]).sort(
                (a, b) => a.config.zIndex - b.config.zIndex
            ),
        [layers]
    );
    const backgroundLayer =
        sortedLayers.find(
            (layer): layer is Extract<LayerWithEditorState, { type: 'background' }> =>
                layer.type === 'background' && layer.config.visible
        ) ?? null;
    const foregroundLayers = sortedLayers.filter((layer) => layer.type !== 'background');
    return (
        <Layer listening={false}>
            {backgroundLayer ? (
                <KonvaBackgroundLayer
                    key={`bg_${backgroundLayer.numericId}`}
                    layer={backgroundLayer}
                    previewScale={1}
                    layout={layout}
                />
            ) : null}
            {foregroundLayers
                .filter((layer) => layer.config.visible)
                .map((layer) => {
                    if (layer.type === 'image') {
                        return <ReadOnlyMediaLayer key={`img_${layer.numericId}`} layer={layer} />;
                    }
                    if (layer.type === 'video') {
                        return <ReadOnlyMediaLayer key={`vid_${layer.numericId}`} layer={layer} />;
                    }
                    if (layer.type === 'web') {
                        return <ReadOnlyMediaLayer key={`web_${layer.numericId}`} layer={layer} />;
                    }
                    if (layer.type === 'text') {
                        return <ReadOnlyTextLayer key={`txt_${layer.numericId}`} layer={layer} />;
                    }
                    if (layer.type === 'shape') {
                        const common = {
                            x: layer.config.cx,
                            y: layer.config.cy,
                            rotation: layer.config.rotation,
                            scaleX: layer.config.scaleX,
                            scaleY: layer.config.scaleY,
                            fill: layer.fill,
                            stroke: layer.strokeColor,
                            strokeWidth: layer.strokeWidth,
                            listening: false as const
                        };
                        if (layer.shape === 'rectangle') {
                            return (
                                <Rect
                                    key={`shape_${layer.numericId}`}
                                    {...common}
                                    width={layer.config.width}
                                    height={layer.config.height}
                                    offsetX={layer.config.width / 2}
                                    offsetY={layer.config.height / 2}
                                    cornerRadius={layer.cornerRadius}
                                    dash={layer.strokeDash}
                                />
                            );
                        }
                        if (layer.shape === 'oval') {
                            return (
                                <Ellipse
                                    key={`shape_${layer.numericId}`}
                                    {...common}
                                    radiusX={layer.config.width / 2}
                                    radiusY={layer.config.height / 2}
                                    dash={layer.strokeDash}
                                />
                            );
                        }
                    }
                    if (layer.type === 'line') {
                        return (
                            <KonvaLineSegments
                                key={`lin_${layer.numericId}`}
                                layer={layer}
                                listening={false}
                            />
                        );
                    }
                    if (layer.type === 'map') {
                        return (
                            <Rect
                                key={`map_${layer.numericId}`}
                                x={layer.config.cx}
                                y={layer.config.cy}
                                width={layer.config.width}
                                height={layer.config.height}
                                scaleX={layer.config.scaleX}
                                scaleY={layer.config.scaleY}
                                offsetX={layer.config.width / 2}
                                offsetY={layer.config.height / 2}
                                rotation={layer.config.rotation}
                                fill="#1f2937"
                                stroke="#334155"
                                strokeWidth={2}
                                listening={false}
                            />
                        );
                    }
                    // Fallback placeholder
                    return (
                        <Rect
                            key={`fallback_${layer.numericId}`}
                            x={layer.config.cx}
                            y={layer.config.cy}
                            width={layer.config.width}
                            height={layer.config.height}
                            offsetX={layer.config.width / 2}
                            offsetY={layer.config.height / 2}
                            rotation={layer.config.rotation}
                            fill="#555"
                            listening={false}
                        />
                    );
                })}
            {grid ? getStageGridLines(layout, 2) : null}
        </Layer>
    );
}

/** A whole slide scaled to a width, for previews and thumbnails. */
export function ReadOnlySlide({
    layers,
    layout,
    width,
    grid = false
}: {
    layers: readonly unknown[];
    layout: StageLayout;
    width: number;
    grid?: boolean;
}) {
    const logicalWidth = layout.columns * layout.screenWidth;
    const scale = width / logicalWidth;
    return (
        <Stage
            width={width}
            height={layout.rows * layout.screenHeight * scale}
            scaleX={scale}
            scaleY={scale}
            listening={false}
        >
            <ReadOnlySlideLayer layers={layers} layout={layout} grid={grid} />
        </Stage>
    );
}
