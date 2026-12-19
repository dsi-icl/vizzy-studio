import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

/** Multi-line text field (prototype `.textarea`). */
function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
    return (
        <textarea
            data-slot="textarea"
            className={cn(
                'flex field-sizing-content min-h-22 w-full resize-none rounded-ctl border border-line-2 bg-field px-3 py-2 text-ui text-text transition-colors outline-none placeholder:text-text-2 focus-visible:border-accent focus-visible:ring-1 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-55 aria-invalid:border-err touch-only:text-body',
                className
            )}
            {...props}
        />
    );
}

export { Textarea };
