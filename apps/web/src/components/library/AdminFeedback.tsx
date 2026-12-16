import { WarningCircleIcon, CloudSlashIcon, ClockIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogTitle,
    DialogDescription
} from '@repo/ui/components/dialog';
import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

export function SkeletonRows({ label = 'Loading', rows = 5 }: { label?: string; rows?: number }) {
    return (
        <div aria-busy="true" className="rounded-lg border px-4 motion-safe:animate-pulse">
            <span className="sr-only">{label}</span>
            {Array.from({ length: rows }, (_, i) => (
                <div
                    key={i}
                    className="flex h-14 items-center gap-6 border-b last:border-0"
                    aria-hidden
                >
                    <span className="h-3 w-1/3 rounded bg-muted" />
                    <span className="h-3 w-1/4 rounded bg-muted" />
                    <span className="ml-auto h-3 w-1/6 rounded bg-muted" />
                </div>
            ))}
        </div>
    );
}
export function Notice({
    state,
    children,
    retry
}: {
    state: 'offline' | 'delayed' | 'degraded' | 'error';
    children: ReactNode;
    retry?: () => void;
}) {
    const Icon =
        state === 'offline' ? CloudSlashIcon : state === 'delayed' ? ClockIcon : WarningCircleIcon;
    return (
        <div
            role={state === 'error' ? 'alert' : 'status'}
            className={
                'flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5 text-[13px] ' +
                (state === 'error'
                    ? 'border-destructive/40 bg-destructive/5 text-destructive'
                    : 'border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200')
            }
        >
            <Icon size={17} aria-hidden />
            <strong className="capitalize">{state}</strong>
            <span className="min-w-44 flex-1">{children}</span>
            {retry && (
                <Button variant="outline" size="xs" onClick={retry}>
                    Try again
                </Button>
            )}
        </div>
    );
}
export function EmptyList({
    title,
    children,
    reset
}: {
    title: string;
    children: ReactNode;
    reset?: () => void;
}) {
    return (
        <div className="mx-auto max-w-md space-y-2 py-4 text-center text-sm">
            <p className="font-medium text-foreground">{title}</p>
            <p className="text-muted-foreground">{children}</p>
            {reset && (
                <Button size="sm" variant="outline" onClick={reset}>
                    Clear filters
                </Button>
            )}
        </div>
    );
}

function onlineEvents(change: () => void) {
    window.addEventListener('offline', change);
    window.addEventListener('online', change);
    return () => {
        window.removeEventListener('offline', change);
        window.removeEventListener('online', change);
    };
}
export function ConnectionStatus() {
    const online = useSyncExternalStore(
        onlineEvents,
        () => navigator.onLine,
        () => true
    );
    return online ? null : (
        <Notice state="offline">The browser is offline. Displayed data may be out of date.</Notice>
    );
}
export function ConfirmTask({
    job,
    close,
    submit
}: {
    job: string;
    close: () => void;
    submit: () => void;
}) {
    return (
        <Dialog
            open
            onOpenChange={(v) => {
                if (!v) close();
            }}
        >
            <DialogContent className="w-[min(92vw,430px)] space-y-4 p-6">
                <DialogTitle className="font-semibold">
                    {job.startsWith('encode:')
                        ? 'Re-encode a copy?'
                        : job === 'refresh'
                          ? 'Check the library?'
                          : 'Retry this job?'}
                </DialogTitle>
                <DialogDescription className="text-sm text-muted-foreground">
                    {job.startsWith('encode:')
                        ? 'Use the retained original for job ' +
                          job.slice(7) +
                          ' to create a separate library asset with the current encoding settings. Existing slides and published releases will stay unchanged.'
                        : job === 'refresh'
                          ? 'Refresh project checks and queue scans for eligible images. This may take time on large libraries.'
                          : 'Reset the attempt count and requeue job ' +
                            job +
                            '. The worker will need the original file.'}
                </DialogDescription>
                <div className="flex justify-end gap-2">
                    <DialogClose className="rounded-lg border px-3 text-sm">Cancel</DialogClose>
                    <Button size="sm" onClick={submit}>
                        {job.startsWith('encode:')
                            ? 'Re-encode copy'
                            : job === 'refresh'
                              ? 'Start check'
                              : 'Retry job'}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
