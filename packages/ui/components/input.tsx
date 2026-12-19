import { Input as InputPrimitive } from '@base-ui/react/input';
import * as React from 'react';

import { cn } from '../lib/utils';

/** Text field (prototype `.input`): 36 px, 48 px on touch-only devices; pair it with `Field`. */
function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
    return (
        <InputPrimitive
            type={type}
            data-slot="input"
            className={cn(
                'h-9 w-full min-w-0 rounded-ctl border border-line-2 bg-field px-3 text-ui text-text transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-ui file:font-medium file:text-text placeholder:text-text-2 focus-visible:border-accent focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:border-err touch-only:h-touch touch-only:text-body',
                className
            )}
            {...props}
        />
    );
}

export { Input };
