'use client';

import { Toggle as TogglePrimitive } from '@base-ui/react/toggle';
import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

/**
 * Segmented control (prototype `.seg`): a small set of mutually exclusive choices, such as the
 * editor's Slides / Split / Source switch. Single choice by default; `value` is an array, as in
 * Base UI's ToggleGroup. Give the group an `aria-label`.
 *
 *   <SegmentedControl aria-label="Editing mode" value={[mode]} onValueChange={([m]) => m && set(m)}>
 *       <SegmentedControlItem value="slides">Slides</SegmentedControlItem>
 *       <SegmentedControlItem value="source">Source</SegmentedControlItem>
 *   </SegmentedControl>
 *
 * An item can render a link instead of a button: `render={<Link to="..." />}`. `size="touch"`
 * gives 48 px items; touch-only devices get them anyway.
 */
const SegmentedSize = React.createContext<'default' | 'touch'>('default');

function SegmentedControl({
    className,
    size = 'default',
    orientation = 'horizontal',
    children,
    ...props
}: ToggleGroupPrimitive.Props & { size?: 'default' | 'touch' }) {
    return (
        <ToggleGroupPrimitive
            data-slot="segmented-control"
            orientation={orientation}
            className={cn(
                'inline-flex shrink-0 gap-0.5 rounded-box border border-line-2 p-0.5 data-[orientation=vertical]:flex-col data-disabled:opacity-45',
                className
            )}
            {...props}
        >
            <SegmentedSize value={size}>{children}</SegmentedSize>
        </ToggleGroupPrimitive>
    );
}

function SegmentedControlItem({ className, ...props }: TogglePrimitive.Props) {
    const size = React.use(SegmentedSize);
    return (
        <TogglePrimitive
            data-slot="segmented-control-item"
            className={cn(
                "inline-flex items-center justify-center gap-1.5 rounded-ctl px-3.5 font-medium whitespace-nowrap text-text-2 transition-colors outline-none hover:text-text focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent disabled:pointer-events-none data-pressed:bg-press data-pressed:text-text touch-only:h-touch touch-only:px-4 touch-only:text-body [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
                size === 'touch' ? 'h-touch px-4 text-body' : 'h-7',
                className
            )}
            {...props}
        />
    );
}

export { SegmentedControl, SegmentedControlItem };
