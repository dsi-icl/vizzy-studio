'use client';

import { Switch as SwitchPrimitive } from '@base-ui/react/switch';
import { cn } from '@repo/ui/lib/utils';

/** On/off switch (prototype `.switch`). Put its label beside it in a `<label>` or use `aria-label`. */
function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
    return (
        <SwitchPrimitive.Root
            data-slot="switch"
            className={cn(
                'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full bg-line-3 transition-colors duration-(--dur) outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-checked:bg-accent data-disabled:cursor-not-allowed data-disabled:opacity-45 touch-only:after:absolute touch-only:after:-inset-3',
                className
            )}
            {...props}
        >
            <SwitchPrimitive.Thumb
                data-slot="switch-thumb"
                className="pointer-events-none block size-4.5 translate-x-0.75 rounded-full bg-background shadow-sm transition-transform duration-(--dur) ease-standard data-checked:translate-x-4.75"
            />
        </SwitchPrimitive.Root>
    );
}

export { Switch };
