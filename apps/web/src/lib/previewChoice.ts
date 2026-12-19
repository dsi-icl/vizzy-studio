import { stageLayoutsEqual, type StageLayout } from '@repo/db/schema';

export function describeLayout(layout: StageLayout) {
    return `${layout.columns}×${layout.rows} · ${layout.screenWidth}×${layout.screenHeight} per screen`;
}

export function previewChoice(
    stage: StageLayout,
    wall: {
        connectedNodes: number;
        livePreviewAllowed: boolean;
        layoutTemplate?: StageLayout | null;
    }
) {
    const { connectedNodes: count, layoutTemplate } = wall;
    const status = count ? `${count} screen${count === 1 ? '' : 's'} online` : 'Offline';
    const reason = !wall.livePreviewAllowed
        ? 'Live preview disabled'
        : layoutTemplate && !stageLayoutsEqual(stage, layoutTemplate)
          ? `Requires ${describeLayout(layoutTemplate)}`
          : null;
    return { status, reason };
}
