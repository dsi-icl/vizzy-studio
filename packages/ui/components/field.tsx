import { WarningCircleIcon } from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

import { Label } from './label';

/**
 * A labelled form field (prototype `.fld`): label, optional marker, the control, then help or an
 * error. The error replaces the help and is announced; give the control `aria-invalid` and
 * `aria-describedby={fieldDescription(id)}` so both are read with it.
 *
 *   <Field id="email" label="Email" help="We send a code to this address." error={error}>
 *       <Input id="email" aria-invalid={!!error} aria-describedby={fieldDescription('email')} />
 *   </Field>
 */
function Field({
    id,
    label,
    optional = false,
    help,
    error,
    disabled = false,
    className,
    children
}: {
    id: string;
    label: React.ReactNode;
    optional?: boolean;
    help?: React.ReactNode;
    error?: React.ReactNode;
    disabled?: boolean;
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <div
            data-slot="field"
            data-disabled={disabled || undefined}
            className={cn('group flex min-w-0 flex-col gap-1.5', className)}
        >
            <Label htmlFor={id}>
                {label}
                {optional ? <span className="font-normal text-text-2">Optional</span> : null}
            </Label>
            {children}
            {error ? (
                <p
                    id={fieldDescription(id)}
                    role="alert"
                    className="flex items-center gap-1.5 font-medium text-err"
                >
                    <WarningCircleIcon className="size-4 shrink-0" aria-hidden />
                    {error}
                </p>
            ) : help ? (
                <p id={fieldDescription(id)} className="text-text-2">
                    {help}
                </p>
            ) : null}
        </div>
    );
}

/** The id of a field's help or error text, for the control's `aria-describedby`. */
function fieldDescription(id: string) {
    return `${id}-description`;
}

export { Field, fieldDescription };
