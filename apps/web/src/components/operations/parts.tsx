import { Button } from '@repo/ui/components/button';
import { cn } from '@repo/ui/lib/utils';
import type { ReactNode } from 'react';

import { Notice, SkeletonRows } from '~/components/library/AdminFeedback';

/** Small framed chip for flags, codes and job states. */
export const chip =
    'inline-flex h-6 items-center gap-1 rounded-ctl border border-line-2 px-2 text-ui text-text-2';

export const dateTime = (n: number) =>
    n ? new Date(n).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export function bytes(n: number) {
    if (n < 1024) return Math.round(n) + ' B';
    const power = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
    return (n / 1024 ** power).toFixed(1) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][power];
}

/** A figure tile: label, number, one quiet line. */
export function Metric({
    title,
    value,
    children,
    className
}: {
    title: string;
    value: string | number;
    children?: ReactNode;
    className?: string;
}) {
    return (
        <div className={cn('flex h-full flex-col items-start gap-1 p-4 text-left', className)}>
            <span className="text-ui text-text-2">{title}</span>
            <strong className="font-mono text-title font-medium tabular-nums">
                {typeof value === 'number' ? value.toLocaleString() : value}
            </strong>
            {children && <span className="text-ui text-text-3">{children}</span>}
        </div>
    );
}

export function Pages({
    page,
    change,
    more
}: {
    page: number;
    change: (n: number) => void;
    more: boolean;
}) {
    if (!page && !more) return null;
    return (
        <nav aria-label="Pages" className="flex items-center justify-end gap-3 text-ui text-text-2">
            <Button variant="outline" disabled={!page} onClick={() => change(page - 1)}>
                Previous
            </Button>
            Page {page + 1}
            <Button variant="outline" disabled={!more} onClick={() => change(page + 1)}>
                Next
            </Button>
        </nav>
    );
}

export function RequestStatus({
    error,
    loading,
    retry,
    children = 'Could not load this report.'
}: {
    error: Error | null;
    loading: boolean;
    retry: () => void;
    children?: ReactNode;
}) {
    if (error)
        return (
            <Notice state="error" retry={retry}>
                {children}
            </Notice>
        );
    return loading ? <SkeletonRows rows={4} /> : null;
}
