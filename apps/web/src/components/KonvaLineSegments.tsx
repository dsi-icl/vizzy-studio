import { memo, type ComponentProps } from 'react';
import { Group, Line } from 'react-konva';

import { getLinePaths, type LayerWithEditorState } from '~/lib/types';

type LineLayer = Extract<LayerWithEditorState, { type: 'line' }>;

type KonvaLineSegmentsProps = Omit<
    ComponentProps<typeof Line>,
    'points' | 'stroke' | 'strokeWidth' | 'dash'
> & {
    layer: LineLayer;
    strokeWidth?: number;
    /** Drag and Transformer handlers: the editor moves and resizes the whole stroke. */
    group?: Omit<ComponentProps<typeof Group>, 'id' | 'children'>;
};

export const KonvaLineSegments = memo(function KonvaLineSegments({
    id,
    layer,
    strokeWidth = layer.strokeWidth,
    group,
    ...lineProps
}: KonvaLineSegmentsProps) {
    // A layer has one id, even when erasing splits it into several paths.
    // Selecting the group lets outlines cover all of the remaining segments.
    return (
        <Group {...group} id={id}>
            {getLinePaths(layer).map((points, pathIndex) => (
                <Line
                    {...lineProps}
                    key={`line-path-${pathIndex}`}
                    points={points}
                    stroke={layer.strokeColor}
                    strokeWidth={strokeWidth}
                    dash={layer.strokeDash}
                    dashEnabled={true}
                    tension={0.4}
                    lineCap="round"
                    lineJoin="round"
                />
            ))}
        </Group>
    );
});
