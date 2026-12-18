import { SegmentedControl, SegmentedControlItem } from '@repo/ui/components/segmented-control';
import { Slider } from '@repo/ui/components/slider';
import { useShallow } from 'zustand/react/shallow';

import { useEditorStore } from '~/lib/editorStore';

import { ColorPickerPopover } from '../ColourPicker';
import { NumberInput } from './NumberInput';

/** Stroke dash patterns, in wall pixels: solid, dotted, dashed and dash-dot (STU-P-53). */
export const DASHES: { label: string; dash: number[] }[] = [
    { label: 'Solid', dash: [] },
    { label: 'Dotted', dash: [10, 100] },
    { label: 'Dashed', dash: [100, 100] },
    { label: 'Dash-dot', dash: [100, 100, 10, 100] }
];

export function DashPreview({ dash }: { dash: number[] }) {
    return (
        <svg width="22" height="12" viewBox="0 0 28 12" aria-hidden>
            <path
                d="M2 6h24"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={dash.map((d) => Math.max(0.5, d / 25)).join(' ') || undefined}
            />
        </svg>
    );
}

/** Stroke widths the slide menu offers at once; the inspector's slider covers the same range. */
export const QUICK_WIDTHS = [5, 10, 20, 30, 50];

/** One labelled row of the inspector: the label on the left, the control on the right. */
export function Row({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="grid min-h-control grid-cols-[5.5rem_1fr] items-center gap-3">
            <span className="text-text-2">{label}</span>
            <div className="flex min-w-0 items-center gap-2">{children}</div>
        </div>
    );
}

export function ColourRow({
    label,
    value,
    onChange
}: {
    label: string;
    value: string;
    onChange: (value: string) => void;
}) {
    return (
        <Row label={label}>
            <ColorPickerPopover value={value} onChange={onChange} tip={label} />
            <span className="truncate font-mono text-text-2 uppercase">{value}</span>
        </Row>
    );
}

export function WidthRow({
    value,
    onChange,
    label = 'Width'
}: {
    value: number;
    onChange: (value: number) => void;
    label?: string;
}) {
    return (
        <Row label={label}>
            <Slider
                aria-label={label}
                value={[value]}
                onValueChange={(v) => onChange(Array.isArray(v) ? v[0] : v)}
                min={QUICK_WIDTHS[0]}
                max={QUICK_WIDTHS.at(-1)}
                step={5}
                className="min-w-24 flex-1"
            />
            <output className="w-8 text-right font-mono text-text-2">{value}</output>
        </Row>
    );
}

export function DashRow({ value, onChange }: { value: number[]; onChange: (d: number[]) => void }) {
    return (
        <Row label="Dash">
            <SegmentedControl
                aria-label="Dash"
                value={[JSON.stringify(value)]}
                onValueChange={(next) => {
                    if (next[0]) onChange(JSON.parse(next[0]));
                }}
            >
                {DASHES.map(({ label, dash }) => (
                    <SegmentedControlItem
                        key={label}
                        value={JSON.stringify(dash)}
                        aria-label={label}
                        title={label}
                    >
                        <DashPreview dash={dash} />
                    </SegmentedControlItem>
                ))}
            </SegmentedControl>
        </Row>
    );
}

/**
 * Fill, stroke, width, dash and corner radius of the selected shape or drawn line, in the
 * inspector (S05/shape-selected, S05/drawing). Changes apply to the selection and become the
 * next shape's or line's defaults, as before.
 */
export function AppearanceFields({ fill, cornerRadius }: { fill: boolean; cornerRadius: boolean }) {
    const s = useEditorStore(
        useShallow((s) => ({
            shapeFill: s.shapeFill,
            setShapeFill: s.setShapeFill,
            strokeColor: s.strokeColor,
            setStrokeColor: s.setStrokeColor,
            strokeWidth: s.strokeWidth,
            setStrokeWidth: s.setStrokeWidth,
            strokeDash: s.strokeDash,
            setStrokeDash: s.setStrokeDash,
            rectangleCornerRadius: s.rectangleCornerRadius,
            setRectangleCornerRadius: s.setRectangleCornerRadius
        }))
    );
    return (
        <div className="flex flex-col gap-1">
            {fill && <ColourRow label="Fill" value={s.shapeFill} onChange={s.setShapeFill} />}
            <ColourRow label="Stroke" value={s.strokeColor} onChange={s.setStrokeColor} />
            <WidthRow label="Stroke width" value={s.strokeWidth} onChange={s.setStrokeWidth} />
            <DashRow value={s.strokeDash} onChange={s.setStrokeDash} />
            {cornerRadius && (
                <Row label="Corner radius">
                    <NumberInput
                        label="Corner radius"
                        unit="px"
                        value={s.rectangleCornerRadius}
                        min={0}
                        step={5}
                        onChange={s.setRectangleCornerRadius}
                    />
                </Row>
            )}
        </div>
    );
}
