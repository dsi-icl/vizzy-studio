'use client';

import { Radio as RadioPrimitive } from '@base-ui/react/radio';
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group';
import { cn } from '@repo/ui/lib/utils';

/** Radio group (prototype `.choices`); `RadioGroupItem` goes in a `<label>` with its text. */
function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
    return (
        <RadioGroupPrimitive
            data-slot="radio-group"
            className={cn('flex flex-col gap-2', className)}
            {...props}
        />
    );
}

function RadioGroupItem({ className, ...props }: RadioPrimitive.Root.Props) {
    return (
        <RadioPrimitive.Root
            data-slot="radio-group-item"
            className={cn(
                'relative inline-grid size-4.5 shrink-0 place-items-center rounded-full border-[1.5px] border-line-3 bg-field outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-checked:border-accent data-checked:bg-accent data-disabled:cursor-not-allowed data-disabled:opacity-50 touch-only:after:absolute touch-only:after:-inset-3',
                className
            )}
            {...props}
        >
            <RadioPrimitive.Indicator
                data-slot="radio-group-indicator"
                className="size-1.5 rounded-full bg-on-accent"
            />
        </RadioPrimitive.Root>
    );
}

export { RadioGroup, RadioGroupItem };
