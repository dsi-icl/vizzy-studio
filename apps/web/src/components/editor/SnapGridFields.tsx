import type { SnapGrid } from '@repo/db/schema';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@repo/ui/components/select';
import { useState } from 'react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';

import { useEditorStore } from '~/lib/editorStore';
import { snapDivisions, snapGridOf, snapSteps } from '~/lib/snapGrid';
import { $updateStage } from '~/server/projects.fns';

import { Row } from './AppearanceFields';

/**
 * The snap grid's step, as divisions per screen across and down (decision 87). It is kept with
 * the format, so every slide of it snaps the same. Only whole-pixel divisions are offered.
 */
export function SnapGridFields({ projectId }: { projectId: string }) {
    const { stageId, layout, stored } = useEditorStore(
        useShallow((s) => ({
            stageId: s.stageId,
            layout: s.stageLayout,
            stored: s.stageSnapGrid
        }))
    );
    const [saving, setSaving] = useState(false);
    const grid = snapGridOf(layout, stored);
    const step = snapSteps(layout, grid);

    const save = async (next: SnapGrid) => {
        if (!stageId || (next.across === grid.across && next.down === grid.down)) return;
        useEditorStore.setState({ stageSnapGrid: next });
        setSaving(true);
        try {
            await $updateStage({ data: { projectId, stageId, snapGrid: next } });
        } catch (error) {
            useEditorStore.setState({ stageSnapGrid: stored });
            toast.error(error instanceof Error ? error.message : 'The snap grid was not saved.');
        } finally {
            setSaving(false);
        }
    };

    const field = (axis: 'across' | 'down', label: string, length: number) => (
        <Row label={label}>
            <Select
                items={snapDivisions(length).map((n) => ({ value: String(n), label: String(n) }))}
                value={String(grid[axis])}
                disabled={saving || !stageId}
                onValueChange={(value) => void save({ ...grid, [axis]: Number(value) })}
            >
                <SelectTrigger aria-label={`Snap divisions ${axis} each screen`} className="w-24">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent align="start">
                    {snapDivisions(length).map((n) => (
                        <SelectItem key={n} value={String(n)}>
                            {n}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <span className="text-text-2">per screen</span>
        </Row>
    );

    return (
        <section
            aria-labelledby="slide-snap"
            className="flex flex-col gap-2 border-t border-line pt-4"
        >
            <h3 id="slide-snap" className="font-semibold">
                Snap grid
            </h3>
            <p className="text-text-2">
                Steps of {step.x} × {step.y} px. The same for every slide in this format.
            </p>
            {field('across', 'Across', layout.screenWidth)}
            {field('down', 'Down', layout.screenHeight)}
        </section>
    );
}
