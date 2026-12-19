'use client';

import { AlertDialog } from '@base-ui/react/alert-dialog';
import { CircleNotchIcon } from '@phosphor-icons/react';
import * as React from 'react';

import { Button } from './button';
import {
    DialogBody,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from './dialog';
import { Input } from './input';
import { Label } from './label';

/**
 * Consequence confirmation (prototype `VK.confirmDialog`): a small alert dialog with Cancel and
 * one confirm button, `danger` for destructive actions. `typed` asks for the exact text (a
 * project or branch name) before the confirm button enables. While `pending`, both buttons are
 * disabled and the confirm button shows `pendingLabel`. `unavailable` disables only the confirm
 * button, while what it would act on is still unknown. The caller closes it when the work ends.
 */
function ConfirmDialog({
    open,
    onOpenChange,
    title,
    description,
    confirmLabel,
    pendingLabel,
    pending = false,
    danger = false,
    typed,
    unavailable = false,
    onConfirm,
    children
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title: React.ReactNode;
    description: React.ReactNode;
    confirmLabel: string;
    pendingLabel?: string;
    pending?: boolean;
    danger?: boolean;
    typed?: string;
    unavailable?: boolean;
    onConfirm: () => void;
    children?: React.ReactNode;
}) {
    const [match, setMatch] = React.useState('');
    const id = React.useId();
    const ready = !typed || match === typed;
    return (
        <AlertDialog.Root
            open={open}
            onOpenChange={(next) => {
                if (!next) setMatch('');
                onOpenChange(next);
            }}
        >
            <DialogContent size="sm">
                <DialogHeader closeLabel={null}>
                    <DialogTitle>{title}</DialogTitle>
                </DialogHeader>
                <DialogBody>
                    <DialogDescription className="text-body">{description}</DialogDescription>
                    {children}
                    {typed ? (
                        <div className="flex flex-col gap-1.5">
                            <Label htmlFor={id}>
                                <span>
                                    Type <span className="font-mono">{typed}</span> to confirm
                                </span>
                            </Label>
                            <Input
                                id={id}
                                className="font-mono"
                                autoComplete="off"
                                spellCheck={false}
                                value={match}
                                onChange={(event) => setMatch(event.target.value)}
                            />
                        </div>
                    ) : null}
                </DialogBody>
                <DialogFooter>
                    <DialogClose render={<Button variant="outline" disabled={pending} />}>
                        Cancel
                    </DialogClose>
                    <Button
                        variant={danger ? 'destructive' : 'default'}
                        disabled={pending || unavailable || !ready}
                        onClick={onConfirm}
                    >
                        {pending ? <CircleNotchIcon className="animate-spin" /> : null}
                        {pending && pendingLabel ? pendingLabel : confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </AlertDialog.Root>
    );
}

export { ConfirmDialog };
