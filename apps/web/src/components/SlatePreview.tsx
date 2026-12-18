import type { KonvaEventObject } from 'konva/lib/Node';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Ellipse, KonvaNodeEvents, Layer, Rect, Stage } from 'react-konva';

import { KonvaBackgroundLayer } from '~/components/KonvaBackgroundLayer';
import { KonvaLineSegments } from '~/components/KonvaLineSegments';
import { PreviewMapLayer, PreviewMediaLayer, PreviewTextLayer } from '~/components/PreviewLayers';
import { getStageGridLines, getStageLogicalSize } from '~/lib/editorHelpers';
import { useEditorStore } from '~/lib/editorStore';

type SlatePreviewProps = {
    stageSlot: RefObject<HTMLDivElement | null>;
    stageScaleFactor: number;
    previewScopeKey: string;
    onScrollTo: (scrollLeft: number) => void;
    onWheel: (e: KonvaEventObject<WheelEvent>) => void;
};

/** The strip is at most this tall, as in the prototype's whole-wall strip (S05). */
const MAX_STRIP_HEIGHT = 128;
/** …and never more than this share of the editor column, so Split keeps room for the stage. */
const MAX_STRIP_SHARE = 0.2;

/** Size of the whole-wall strip: the wall's aspect ratio, as wide as fits. */
export function stripSize(
    wall: { width: number; height: number },
    room: { width: number; height: number }
) {
    if (wall.width <= 0 || wall.height <= 0 || room.width <= 0) return { width: 0, height: 0 };
    const ratio = wall.width / wall.height;
    const height = Math.min(
        room.width / ratio,
        MAX_STRIP_HEIGHT,
        Math.max(16, room.height * MAX_STRIP_SHARE)
    );
    return { width: height * ratio, height };
}

/** The part of the wall the stage shows, in wall units, clamped to the wall. */
export function visibleSpan(
    wallWidth: number,
    stage: { scrollLeft: number; clientWidth: number; scale: number }
) {
    const scale = Math.max(stage.scale, 1e-6);
    const width = Math.min(wallWidth, stage.clientWidth / scale);
    const x = Math.max(0, Math.min(wallWidth - width, stage.scrollLeft / scale));
    return { x, width };
}

export function SlatePreview({
    stageSlot,
    stageScaleFactor,
    previewScopeKey,
    onScrollTo,
    onWheel
}: SlatePreviewProps) {
    const layers = useEditorStore((s) => s.layers);
    const showGrid = useEditorStore((s) => s.showGrid);
    const stageLayout = useEditorStore((s) => s.stageLayout);
    const strip = useRef<HTMLDivElement>(null);
    const [room, setRoom] = useState({ width: 0, height: 0 });
    const [view, setView] = useState({ scrollLeft: 0, clientWidth: 0 });

    // The strip follows its column (window, panels, Split) and the stage's scroll and width.
    // A passive effect: the stage slot is a later sibling, so its ref is set only after layout.
    useEffect(() => {
        const box = strip.current;
        const column = box?.parentElement;
        const slot = stageSlot.current;
        if (!box || !column || !slot) return;
        const measure = () => {
            setRoom((old) =>
                old.width === box.clientWidth && old.height === column.clientHeight
                    ? old
                    : { width: box.clientWidth, height: column.clientHeight }
            );
            setView((old) =>
                old.scrollLeft === slot.scrollLeft && old.clientWidth === slot.clientWidth
                    ? old
                    : { scrollLeft: slot.scrollLeft, clientWidth: slot.clientWidth }
            );
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(box);
        observer.observe(column);
        observer.observe(slot);
        slot.addEventListener('scroll', measure, { passive: true });
        return () => {
            observer.disconnect();
            slot.removeEventListener('scroll', measure);
        };
    }, [stageSlot]);

    const { width: logicalStageWidth, height: logicalStageHeight } =
        getStageLogicalSize(stageLayout);
    const size = stripSize({ width: logicalStageWidth, height: logicalStageHeight }, room);
    const previewScale = size.width / Math.max(logicalStageWidth, 1);
    const span = visibleSpan(logicalStageWidth, { ...view, scale: stageScaleFactor });
    const frame = useMemo(
        () =>
            typeof document === 'undefined'
                ? ''
                : getComputedStyle(document.documentElement).getPropertyValue('--on-stage').trim(),
        []
    );

    const scrollTo = (x: number) => {
        const left = Math.max(0, Math.min(logicalStageWidth - span.width, x));
        onScrollTo(left * Math.max(stageScaleFactor, 1e-6));
    };
    const handleHorizontalDragMove: KonvaNodeEvents['onDragMove'] = (e) => {
        const x = Math.max(0, Math.min(logicalStageWidth - span.width, e.target.x()));
        e.target.x(x);
        e.target.y(0);
        scrollTo(x);
    };

    return (
        <div ref={strip} className="flex shrink-0 justify-center overflow-hidden overscroll-none">
            <Stage
                width={size.width}
                height={size.height}
                scaleX={previewScale}
                scaleY={previewScale}
                onWheel={onWheel}
                onClick={(e) => {
                    const pointer = e.target.getStage()?.getPointerPosition()?.x ?? 0;
                    scrollTo(pointer / Math.max(previewScale, 1e-6) - span.width / 2);
                }}
                aria-label="Whole wall"
                className="block cursor-pointer bg-stage"
            >
                <Layer>
                    {Array.from(layers.values())
                        .sort((a, b) => a.config.zIndex - b.config.zIndex)
                        .filter((shape) => shape.config.visible)
                        .map((shape) => {
                            if (shape.type === 'line')
                                return (
                                    <KonvaLineSegments
                                        key={`lin_${shape.numericId}`}
                                        layer={shape}
                                        strokeWidth={shape.strokeWidth * 2}
                                    />
                                );
                            if (shape.type === 'shape') {
                                if (shape.shape === 'oval')
                                    return (
                                        <Ellipse
                                            key={shape.numericId}
                                            x={shape.config.cx}
                                            y={shape.config.cy}
                                            radiusX={shape.config.width / 2}
                                            radiusY={shape.config.height / 2}
                                            rotation={shape.config.rotation}
                                            fill={shape.fill}
                                            stroke={shape.strokeColor}
                                            strokeWidth={shape.strokeWidth * 2}
                                            dash={shape.strokeDash}
                                            lineCap="round"
                                            lineJoin="round"
                                            listening={false}
                                        />
                                    );
                                if (shape.shape === 'rectangle')
                                    return (
                                        <Rect
                                            key={shape.numericId}
                                            x={shape.config.cx}
                                            y={shape.config.cy}
                                            width={shape.config.width}
                                            height={shape.config.height}
                                            offsetX={shape.config.width / 2}
                                            offsetY={shape.config.height / 2}
                                            cornerRadius={shape.cornerRadius}
                                            rotation={shape.config.rotation}
                                            fill={shape.fill}
                                            stroke={shape.strokeColor}
                                            strokeWidth={shape.strokeWidth * 2}
                                            dash={shape.strokeDash}
                                            dashOffset={(shape.strokeDash[0] ?? 0) / 2}
                                            lineCap="round"
                                            lineJoin="round"
                                            listening={false}
                                        />
                                    );
                            }
                            if (shape.type === 'background') {
                                return (
                                    <KonvaBackgroundLayer
                                        key={`bg_${shape.numericId}`}
                                        layer={shape}
                                        previewScale={1}
                                        layout={stageLayout}
                                    />
                                );
                            }
                            if (
                                shape.type === 'image' ||
                                shape.type === 'video' ||
                                shape.type === 'web'
                            ) {
                                return (
                                    <PreviewMediaLayer
                                        key={shape.numericId}
                                        shape={shape}
                                        stageScaleFactor={1}
                                    />
                                );
                            }
                            if (shape.type === 'text') {
                                return (
                                    <PreviewTextLayer
                                        key={shape.numericId}
                                        shape={shape}
                                        stageScaleFactor={1}
                                    />
                                );
                            }
                            if (shape.type === 'map') {
                                return (
                                    <PreviewMapLayer
                                        key={shape.numericId}
                                        shape={shape}
                                        previewKey={`${previewScopeKey}/${shape.numericId}`}
                                    />
                                );
                            }
                            return (
                                <Rect
                                    key={shape.numericId}
                                    x={shape.config.cx}
                                    y={shape.config.cy}
                                    width={shape.config.width}
                                    height={shape.config.height}
                                    offsetX={shape.config.width / 2}
                                    offsetY={shape.config.height / 2}
                                    rotation={shape.config.rotation}
                                    fill="#555"
                                    listening={false}
                                />
                            );
                        })}
                    <Rect
                        x={span.x}
                        y={0}
                        width={span.width}
                        height={logicalStageHeight}
                        fill={frame}
                        opacity={0.2}
                        draggable
                        onDragMove={handleHorizontalDragMove}
                    />
                    <Rect
                        x={span.x}
                        y={0}
                        width={span.width}
                        height={logicalStageHeight}
                        stroke={frame}
                        strokeWidth={2}
                        strokeScaleEnabled={false}
                        listening={false}
                    />
                    {showGrid && getStageGridLines(stageLayout)}
                </Layer>
            </Stage>
        </div>
    );
}
