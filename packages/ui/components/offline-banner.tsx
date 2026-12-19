import {
    ArrowClockwiseIcon,
    CircleNotchIcon,
    WifiHighIcon,
    WifiSlashIcon
} from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

import { Button } from './button';

/**
 * Connection banner (prototype `.ed-offline-bar`): shown in place, above the work it affects.
 * `reconnecting` while the client retries, `offline` once it has given up (with Refresh), and
 * `recovered` briefly after the connection returns. Announced politely.
 */
function OfflineBanner({
    state,
    title,
    body,
    onRefresh,
    className
}: {
    state: 'reconnecting' | 'offline' | 'recovered';
    title?: React.ReactNode;
    body?: React.ReactNode;
    onRefresh?: () => void;
    className?: string;
}) {
    const copy = {
        reconnecting: { title: 'Connection lost', body: 'Reconnecting…' },
        offline: { title: 'Connection lost', body: 'Refresh the page to reconnect.' },
        recovered: { title: 'Reconnected', body: null }
    }[state];
    return (
        <output
            data-slot="offline-banner"
            data-state={state}
            aria-live="polite"
            className={cn(
                'flex shrink-0 items-center gap-2.5 rounded-box border py-2 pr-2 pl-3 text-text',
                state === 'recovered' ? 'border-line-2 bg-raised' : 'border-warn bg-warn-bg',
                className
            )}
        >
            {state === 'recovered' ? (
                <WifiHighIcon className="size-4 shrink-0 text-ok" aria-hidden />
            ) : state === 'reconnecting' ? (
                <CircleNotchIcon className="size-4 shrink-0 animate-spin text-warn" aria-hidden />
            ) : (
                <WifiSlashIcon className="size-4 shrink-0 text-warn" aria-hidden />
            )}
            <b className="font-semibold">{title ?? copy.title}</b>
            <span className="min-w-0 flex-1 truncate text-text-2">{body ?? copy.body}</span>
            {state === 'offline' ? (
                <Button
                    variant="outline"
                    size="sm"
                    onClick={onRefresh ?? (() => window.location.reload())}
                >
                    <ArrowClockwiseIcon />
                    Refresh
                </Button>
            ) : (
                <span className="h-7" />
            )}
        </output>
    );
}

export { OfflineBanner };
