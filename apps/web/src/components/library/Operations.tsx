import { Button } from '@repo/ui/components/button';
import type { ReactNode } from 'react';

export const subtitle = 'text-xs font-medium text-muted-foreground';
export const pill = 'inline-flex items-center rounded-md border bg-muted/40 px-2 py-1 text-xs';
export const tab =
    'whitespace-nowrap border-b-2 border-transparent px-1 py-3 text-[13px] font-medium capitalize text-muted-foreground hover:text-foreground aria-pressed:border-foreground aria-pressed:text-foreground';
export const dateTime = (n: number) =>
    n ? new Date(n).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
export function Metric({
    title,
    value,
    children
}: {
    title: string;
    value: string | number;
    children?: ReactNode;
}) {
    return (
        <div className="flex h-full flex-col items-start gap-2 p-4 text-left">
            <span className={subtitle}>{title}</span>
            <strong className="font-mono text-2xl font-medium tracking-tight tabular-nums">
                {typeof value === 'number' ? value.toLocaleString() : value}
            </strong>
            {children && <span className="text-xs text-muted-foreground">{children}</span>}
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
        <div className="flex items-center justify-end gap-3 text-xs">
            <Button variant="outline" size="xs" disabled={!page} onClick={() => change(page - 1)}>
                Previous
            </Button>
            Page {page + 1}
            <Button variant="outline" size="xs" disabled={!more} onClick={() => change(page + 1)}>
                Next
            </Button>
        </div>
    );
}
export function RequestStatus({
    error,
    loading,
    retry
}: {
    error: Error | null;
    loading: boolean;
    retry: () => void;
}) {
    if (error)
        return (
            <p role="alert" className="rounded-lg border p-5 text-sm">
                Could not load this report.{' '}
                <button className="underline" onClick={retry}>
                    Try again
                </button>
            </p>
        );
    return loading ? (
        <output className="rounded-lg border p-6 text-sm text-muted-foreground">Loading…</output>
    ) : null;
}
