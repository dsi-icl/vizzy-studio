import {
    ArrowClockwiseIcon,
    FolderIcon,
    WarningCircleIcon,
    WarningIcon,
    type Icon
} from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

import { Button } from './button';

/**
 * Empty, error, loading and progress feedback (prototype F05, `VK.empty`, `VK.errorBlock`,
 * `VK.progress`). Say what happened and what to do next, in one or two short sentences.
 */

/** Nothing here yet: an icon, a title, one sentence and at most one action. */
function EmptyState({
    icon: IconComponent = FolderIcon,
    title,
    body,
    action,
    bare = false,
    className
}: {
    icon?: Icon;
    title: React.ReactNode;
    body?: React.ReactNode;
    action?: React.ReactNode;
    /** Without the dashed frame, for use inside panels. */
    bare?: boolean;
    className?: string;
}) {
    return (
        <div
            data-slot="empty-state"
            className={cn(
                'flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center',
                !bare && 'rounded-box border border-dashed border-line-2',
                className
            )}
        >
            <IconComponent className="mb-1 size-7 text-text-2" aria-hidden />
            <h2 className="text-body font-semibold">{title}</h2>
            {body ? <p className="max-w-110 text-body text-text-2">{body}</p> : null}
            {action ? <div className="mt-2 flex gap-3">{action}</div> : null}
        </div>
    );
}

/**
 * Something failed: a bold title, what it means, an optional technical detail in mono, and an
 * action. Pass `onRetry` for the usual Retry button, or `action` for anything else. Announced as
 * an alert. `tone="warn"` for a problem that does not block.
 */
function ErrorNotice({
    title,
    body,
    detail,
    action,
    onRetry,
    retryLabel = 'Retry',
    retrying = false,
    tone = 'err',
    className
}: {
    title: React.ReactNode;
    body?: React.ReactNode;
    detail?: string;
    action?: React.ReactNode;
    onRetry?: () => void;
    retryLabel?: string;
    retrying?: boolean;
    tone?: 'err' | 'warn';
    className?: string;
}) {
    const IconComponent = tone === 'warn' ? WarningIcon : WarningCircleIcon;
    return (
        <div
            data-slot="error-notice"
            role="alert"
            className={cn(
                'flex gap-3.5 rounded-r-ctl border-l-2 px-4 py-3.5',
                tone === 'warn' ? 'border-warn bg-warn-bg' : 'border-err bg-err-bg',
                className
            )}
        >
            <IconComponent
                className={cn(
                    'mt-0.5 size-4.5 shrink-0',
                    tone === 'warn' ? 'text-warn' : 'text-err'
                )}
                aria-hidden
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="font-semibold">{title}</span>
                {body ? <span>{body}</span> : null}
                {detail ? (
                    <span className="font-mono break-words whitespace-pre-wrap text-text-2">
                        {detail}
                    </span>
                ) : null}
            </div>
            {action || onRetry ? (
                <div className="shrink-0 self-center">
                    {action ?? (
                        <Button variant="outline" onClick={onRetry} disabled={retrying}>
                            <ArrowClockwiseIcon className={cn(retrying && 'animate-spin')} />
                            {retryLabel}
                        </Button>
                    )}
                </div>
            ) : null}
        </div>
    );
}

/** A quiet line saying what is loading or happening: "Loading projects". */
function LoadingNotice({ children, className }: { children: React.ReactNode; className?: string }) {
    return (
        <output
            data-slot="loading-notice"
            className={cn('flex items-center gap-2 text-text-2', className)}
        >
            <span
                aria-hidden
                className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-line-2 border-t-text-2 motion-reduce:animate-none"
            />
            {children}
        </output>
    );
}

/**
 * Progress bar with a label and a note ("62 %", "About a minute left"). `value` null is
 * indeterminate. Tones: accent (default), warn, err, neutral.
 */
function Progress({
    value,
    label,
    note,
    tone = 'accent',
    className
}: {
    value: number | null;
    label?: React.ReactNode;
    note?: React.ReactNode;
    tone?: 'accent' | 'warn' | 'err' | 'neutral';
    className?: string;
}) {
    const fill = { accent: 'bg-accent', warn: 'bg-warn', err: 'bg-err', neutral: 'bg-text-2' }[
        tone
    ];
    return (
        <div data-slot="progress" className={cn('flex min-w-0 flex-col gap-1.5', className)}>
            {label || note ? (
                <div className="flex justify-between gap-3 text-text-2">
                    <span className="min-w-0 truncate">{label}</span>
                    {note ? <span className="shrink-0 tabular-nums">{note}</span> : null}
                </div>
            ) : null}
            <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={value ?? undefined}
                aria-label={typeof label === 'string' ? label : undefined}
                className="relative h-1 overflow-hidden rounded-[2px] bg-line-2"
            >
                <span
                    className={cn(
                        'absolute inset-y-0 left-0 rounded-[2px] transition-[width] duration-(--dur)',
                        fill,
                        value === null &&
                            'w-[30%] animate-[progress-sweep_1.2s_infinite] motion-reduce:left-0 motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-40'
                    )}
                    style={
                        value === null
                            ? undefined
                            : { width: `${Math.max(0, Math.min(100, value))}%` }
                    }
                />
            </div>
        </div>
    );
}

export { EmptyState, ErrorNotice, LoadingNotice, Progress };
