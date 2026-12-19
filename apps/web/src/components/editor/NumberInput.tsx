import { NumberField } from '@base-ui/react/number-field';
import { cn } from '@repo/ui/lib/utils';

/**
 * A compact number field for the inspector rows: arrow keys and the wheel step it, and dragging
 * its unit sideways scrubs it. The row gives the visible label; `label` names the input.
 */
export function NumberInput({
    label,
    value,
    onChange,
    unit,
    step = 1,
    smallStep,
    min,
    max,
    disabled,
    format,
    className
}: {
    label: string;
    value: number;
    onChange: (value: number) => void;
    unit?: string;
    step?: number;
    smallStep?: number;
    min?: number;
    max?: number;
    disabled?: boolean;
    format?: Intl.NumberFormatOptions;
    className?: string;
}) {
    return (
        <NumberField.Root
            value={value}
            onValueChange={(v) => {
                if (v !== null && Number.isFinite(v)) onChange(v);
            }}
            step={step}
            smallStep={smallStep}
            min={min}
            max={max}
            disabled={disabled}
            format={format}
            allowWheelScrub
            className={cn('min-w-0 flex-1', className)}
        >
            <NumberField.Group className="flex h-control items-center rounded-ctl border border-line-2 bg-field focus-within:outline-2 focus-within:-outline-offset-1 focus-within:outline-accent data-disabled:opacity-45">
                <NumberField.Input
                    aria-label={label}
                    className="h-full min-w-0 flex-1 bg-transparent px-2 font-mono tabular-nums outline-none"
                    onKeyDownCapture={(event) => event.stopPropagation()}
                    onKeyUpCapture={(event) => event.stopPropagation()}
                />
                {unit && (
                    <NumberField.ScrubArea className="cursor-ew-resize px-2 text-text-3 select-none">
                        {unit}
                    </NumberField.ScrubArea>
                )}
            </NumberField.Group>
        </NumberField.Root>
    );
}
