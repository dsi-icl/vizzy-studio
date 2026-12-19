'use client';

import { Dialog as SheetPrimitive } from '@base-ui/react/dialog';
import { XIcon } from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

import { Button } from './button';
import { DialogBackdrop } from './dialog';

/**
 * Side sheet (prototype `.sheet`): a modal panel from the right edge (or the bottom), for details
 * and forms that keep the page in view. Full width below 768 px. Compose `SheetHeader` (title and
 * close button), `SheetBody` and `SheetFooter`.
 *
 *   <Sheet open={open} onOpenChange={setOpen}>
 *       <SheetContent size="lg">
 *           <SheetHeader><SheetTitle>Replace file</SheetTitle></SheetHeader>
 *           <SheetBody>...</SheetBody>
 *           <SheetFooter><Button>Replace</Button></SheetFooter>
 *       </SheetContent>
 *   </Sheet>
 */
function Sheet({ ...props }: SheetPrimitive.Root.Props) {
    return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({ ...props }: SheetPrimitive.Trigger.Props) {
    return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: SheetPrimitive.Close.Props) {
    return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

const sheetSizes = {
    md: 'md:w-110',
    lg: 'md:w-130',
    xl: 'md:w-180'
} as const;

function SheetContent({
    className,
    side = 'right',
    size = 'md',
    ...props
}: SheetPrimitive.Popup.Props & { side?: 'right' | 'bottom'; size?: keyof typeof sheetSizes }) {
    return (
        <SheetPrimitive.Portal>
            <DialogBackdrop />
            <SheetPrimitive.Popup
                data-slot="sheet-content"
                data-side={side}
                className={cn(
                    'fixed z-50 flex flex-col bg-raised text-text outline-hidden duration-(--dur) ease-standard data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0',
                    side === 'right'
                        ? [
                              'inset-y-0 right-0 w-full max-w-full border-l border-line-2 shadow-sheet data-open:slide-in-from-right-6 data-closed:slide-out-to-right-6',
                              sheetSizes[size]
                          ]
                        : 'inset-x-0 bottom-0 max-h-[72dvh] rounded-t-box border-t border-line-2 shadow-pop data-open:slide-in-from-bottom-6 data-closed:slide-out-to-bottom-6',
                    className
                )}
                {...props}
            />
        </SheetPrimitive.Portal>
    );
}

function SheetHeader({
    className,
    children,
    closeLabel = 'Close',
    ...props
}: React.ComponentProps<'header'> & { closeLabel?: string | null }) {
    return (
        <header
            data-slot="sheet-header"
            className={cn(
                'flex h-19 shrink-0 items-center justify-between gap-4 border-b border-line pr-6 pl-8 max-md:h-16 max-md:pr-4 max-md:pl-5',
                className
            )}
            {...props}
        >
            <div className="min-w-0">{children}</div>
            {closeLabel ? (
                <SheetPrimitive.Close
                    render={<Button variant="ghost" size="icon" aria-label={closeLabel} />}
                >
                    <XIcon className="size-5" />
                </SheetPrimitive.Close>
            ) : null}
        </header>
    );
}

function SheetTitle({ className, ...props }: SheetPrimitive.Title.Props) {
    return (
        <SheetPrimitive.Title
            data-slot="sheet-title"
            className={cn('truncate text-title font-semibold', className)}
            {...props}
        />
    );
}

function SheetDescription({ className, ...props }: SheetPrimitive.Description.Props) {
    return (
        <SheetPrimitive.Description
            data-slot="sheet-description"
            className={cn('text-text-2', className)}
            {...props}
        />
    );
}

function SheetBody({ className, ...props }: React.ComponentProps<'div'>) {
    return (
        <div
            data-slot="sheet-body"
            className={cn(
                'flex min-h-0 flex-1 flex-col gap-8 overflow-auto px-8 py-7 max-md:px-5 max-md:py-6',
                className
            )}
            {...props}
        />
    );
}

function SheetFooter({ className, ...props }: React.ComponentProps<'footer'>) {
    return (
        <footer
            data-slot="sheet-footer"
            className={cn(
                'flex shrink-0 items-center justify-end gap-3 border-t border-line px-8 py-5 max-md:px-5 max-md:py-4',
                className
            )}
            {...props}
        />
    );
}

export {
    Sheet,
    SheetBody,
    SheetClose,
    SheetContent,
    SheetDescription,
    SheetFooter,
    SheetHeader,
    SheetTitle,
    SheetTrigger
};
