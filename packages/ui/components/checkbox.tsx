'use client';

import { Checkbox as CheckboxPrimitive } from '@base-ui/react/checkbox';
import { CheckIcon, MinusIcon } from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';

/** Checkbox (prototype `.choice`). Wrap it with its text in a `<label>`. */
function Checkbox({ className, ...props }: CheckboxPrimitive.Root.Props) {
    return (
        <CheckboxPrimitive.Root
            data-slot="checkbox"
            className={cn(
                'peer relative inline-grid size-4.5 shrink-0 place-items-center rounded-[4px] border-[1.5px] border-line-3 bg-field text-on-accent outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-indeterminate:border-accent data-indeterminate:bg-accent data-checked:border-accent data-checked:bg-accent data-disabled:cursor-not-allowed data-disabled:opacity-50 touch-only:after:absolute touch-only:after:-inset-3',
                className
            )}
            {...props}
        >
            <CheckboxPrimitive.Indicator
                data-slot="checkbox-indicator"
                className="grid place-items-center"
                render={(indicatorProps, state) => (
                    <span {...indicatorProps}>
                        {state.indeterminate ? (
                            <MinusIcon weight="bold" className="size-3" />
                        ) : (
                            <CheckIcon weight="bold" className="size-3" />
                        )}
                    </span>
                )}
            />
        </CheckboxPrimitive.Root>
    );
}

export { Checkbox };
