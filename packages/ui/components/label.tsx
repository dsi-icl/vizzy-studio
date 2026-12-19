import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

/** Field label (prototype `.fld-label`). */
function Label({ className, ...props }: React.ComponentProps<'label'>) {
    return (
        // oxlint-disable-next-line jsx_a11y/label-has-associated-control
        <label
            data-slot="label"
            className={cn(
                'flex items-baseline gap-2 text-ui font-medium text-text select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:text-text-2 peer-disabled:cursor-not-allowed peer-disabled:text-text-2',
                className
            )}
            {...props}
        />
    );
}

export { Label };
