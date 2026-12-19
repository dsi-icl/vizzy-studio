import { stageLayoutsEqual, type StageLayout } from '@repo/db/schema';

/**
 * The checks on a release and a wall before anything binds. Every source, Gallery included,
 * needs the wall's layout when the wall has one (GAL-23); the refusal reaches the requester
 * (GAL-20).
 */
export function checkBindTarget<Stage extends { id: string; layout: StageLayout }>(
    stages: readonly Stage[],
    stageId: string | undefined,
    wall: { bindingRevision?: number; layoutTemplate?: StageLayout | null },
    expectedRevision?: number
):
    | { stage: Stage; revision: number; error?: undefined }
    | { error: 'invalid_stage' | 'stale_binding' | 'layout_mismatch' } {
    const stage = stages.find(({ id }) => id === stageId);
    if (!stage) return { error: 'invalid_stage' };
    const revision = wall.bindingRevision ?? 0;
    if (expectedRevision !== undefined && expectedRevision !== revision)
        return { error: 'stale_binding' };
    if (wall.layoutTemplate && !stageLayoutsEqual(stage.layout, wall.layoutTemplate))
        return { error: 'layout_mismatch' };
    return { stage, revision };
}
