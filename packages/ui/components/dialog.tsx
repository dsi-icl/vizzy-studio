'use client';

import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { XIcon } from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

import { Button } from './button';

/**
 * Modal dialog (prototype `.dialog`): centred on a scrim, raised surface, 8 px radius. Esc and the
 * close button return focus to the trigger; Tab stays inside.
 *
 * Kit layout: give `DialogContent` a `size` and compose `DialogHeader` (title and close button),
 * `DialogBody` and `DialogFooter` (actions on the right, the primary last). Without `size` the
 * content is a bare surface that the caller lays out.
 */
function Dialog({ ...props }: DialogPrimitive.Root.Props) {
    return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
    return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
    return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

const dialogSizes = {
    sm: 'w-105',
    md: 'w-130',
    lg: 'w-180'
} as const;

function DialogBackdrop({ className, ...props }: DialogPrimitive.Backdrop.Props) {
    return (
        <DialogPrimitive.Backdrop
            data-slot="dialog-backdrop"
            className={cn(
                'fixed inset-0 z-50 bg-scrim duration-(--dur-fast) data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
                className
            )}
            {...props}
        />
    );
}

function DialogContent({
    className,
    size,
    ...props
}: DialogPrimitive.Popup.Props & { size?: keyof typeof dialogSizes }) {
    return (
        <DialogPrimitive.Portal>
            <DialogBackdrop />
            <DialogPrimitive.Popup
                data-slot="dialog-content"
                className={cn(
                    'fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-64px)] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-box bg-raised text-text shadow-pop outline-hidden duration-(--dur-slow) data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:fade-out-0',
                    size && ['flex flex-col', dialogSizes[size]],
                    className
                )}
                {...props}
            />
        </DialogPrimitive.Portal>
    );
}

function DialogHeader({
    className,
    children,
    closeLabel = 'Close',
    ...props
}: React.ComponentProps<'header'> & { closeLabel?: string | null }) {
    return (
        <header
            data-slot="dialog-header"
            className={cn(
                'flex h-16 shrink-0 items-center justify-between gap-4 border-b border-line pr-4 pl-6',
                className
            )}
            {...props}
        >
            <div className="min-w-0">{children}</div>
            {closeLabel ? (
                <DialogPrimitive.Close
                    render={<Button variant="ghost" size="icon" aria-label={closeLabel} />}
                >
                    <XIcon className="size-5" />
                </DialogPrimitive.Close>
            ) : null}
        </header>
    );
}

function DialogBody({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot="dialog-body"
            className={cn('flex min-h-0 flex-col gap-4 overflow-auto p-6', className)}
            {...props}
        />
    );
}

function DialogFooter({ className, ...props }: React.ComponentProps<'footer'>) {
    return (
        <footer
            data-slot="dialog-footer"
            className={cn(
                'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4',
                className
            )}
            {...props}
        />
    );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
    return (
        <DialogPrimitive.Title
            data-slot="dialog-title"
            className={cn('truncate text-body font-semibold', className)}
            {...props}
        />
    );
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
    return (
        <DialogPrimitive.Description
            data-slot="dialog-description"
            className={cn('text-text-2', className)}
            {...props}
        />
    );
}

export {
    Dialog,
    DialogBackdrop,
    DialogBody,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger
};
