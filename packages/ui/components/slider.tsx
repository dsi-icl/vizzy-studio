'use client';

import { Slider as SliderPrimitive } from '@base-ui/react/slider';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

function Slider({
    className,
    defaultValue,
    value,
    min = 0,
    max = 100,
    ...props
}: SliderPrimitive.Root.Props) {
    const _values = React.useMemo(
        () =>
            Array.isArray(value) ? value : Array.isArray(defaultValue) ? defaultValue : [min, max],
        [value, defaultValue, min, max]
    );

    return (
        <SliderPrimitive.Root
            className={cn('data-horizontal:w-full data-vertical:h-full', className)}
            data-slot="slider"
            defaultValue={defaultValue}
            value={value}
            min={min}
            max={max}
            thumbAlignment="edge"
            {...props}
        >
            <SliderPrimitive.Control className="relative flex w-full touch-none items-center select-none data-disabled:opacity-50 data-vertical:h-full data-vertical:min-h-40 data-vertical:w-auto data-vertical:flex-col">
                <SliderPrimitive.Track
                    data-slot="slider-track"
                    className="relative grow overflow-hidden rounded-full bg-line-2 select-none data-horizontal:h-1 data-horizontal:w-full data-vertical:h-full data-vertical:w-1"
                >
                    <SliderPrimitive.Indicator
                        data-slot="slider-range"
                        className="bg-accent select-none data-horizontal:h-full data-vertical:w-full"
                    />
                </SliderPrimitive.Track>
                {Array.from({ length: _values.length }, (_, index) => (
                    <SliderPrimitive.Thumb
                        data-slot="slider-thumb"
                        key={index}
                        className="relative block size-4 shrink-0 rounded-full border-2 border-accent bg-field shadow-sm transition-[box-shadow] select-none after:absolute after:-inset-2 hover:ring-4 hover:ring-accent-bg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:ring-4 active:ring-accent-bg disabled:pointer-events-none disabled:opacity-50 touch-only:after:-inset-4"
                    />
                ))}
            </SliderPrimitive.Control>
        </SliderPrimitive.Root>
    );
}

export { Slider };
