import { MagnifyingGlassIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { EmptyState, ErrorNotice } from '@repo/ui/components/feedback';
import { OfflineBanner } from '@repo/ui/components/offline-banner';
import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

export { SkeletonRows } from '@repo/ui/components/skeleton';

/** "Could not load" (with Retry) or a warning that does not block. */
export function Notice({
    state,
    children,
    retry
}: {
    state: 'delayed' | 'degraded' | 'error';
    children: ReactNode;
    retry?: () => void;
}) {
    return (
        <ErrorNotice
            tone={state === 'error' ? 'err' : 'warn'}
            title={
                state === 'error' ? 'Could not load' : state === 'delayed' ? 'Delayed' : 'Degraded'
            }
            body={children}
            onRetry={retry}
        />
    );
}

/** No results: a title, one sentence and Clear filters when filters hide the rows. */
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
        <EmptyState
            bare
            icon={reset ? MagnifyingGlassIcon : undefined}
            title={title}
            body={children}
            action={
                reset ? (
                    <Button variant="outline" onClick={reset}>
                        Clear filters
                    </Button>
                ) : undefined
            }
        />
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
/** "The browser is offline" on every Operations page (OPS-P-04). */
export function ConnectionStatus() {
    const online = useSyncExternalStore(
        onlineEvents,
        () => navigator.onLine,
        () => true
    );
    return online ? null : (
        <OfflineBanner
            state="offline"
            title="The browser is offline"
            body="What you see may be out of date."
            onRefresh={() => window.location.reload()}
        />
    );
}

/** Confirmation before Retry, Re-encode copy and Check library (OPS-P-80). */
export function ConfirmTask({
    job,
    close,
    submit
}: {
    job: string;
    close: () => void;
    submit: () => void;
}) {
    const encode = job.startsWith('encode:');
    const refresh = job === 'refresh';
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) close();
            }}
            title={
                encode ? 'Re-encode a copy?' : refresh ? 'Check the library?' : 'Retry this job?'
            }
            description={
                encode
                    ? `Use the original kept for job ${job.slice(7)} to make a separate copy with the current encoding settings. Slides and releases keep the file they use now.`
                    : refresh
                      ? 'Check every project again and queue scans for images not yet read. This may take a while on a large library.'
                      : `Reset the tries and queue job ${job} again. The worker needs the original file.`
            }
            confirmLabel={encode ? 'Re-encode copy' : refresh ? 'Start check' : 'Retry job'}
            onConfirm={submit}
        />
    );
}
