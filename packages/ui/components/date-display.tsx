import { formatDistanceToNow } from 'date-fns';
import { useEffect, useState, useSyncExternalStore } from 'react';

type DateDisplayProps = {
    value: unknown;
    fallback?: string;
    className?: string;
    updateIntervalMs?: number;
    addSuffix?: boolean;
    title?: boolean;
};

const subscribeNothing = () => () => {};

/** False on the server and while the browser hydrates its markup, then true. */
function useHydrated() {
    return useSyncExternalStore(
        subscribeNothing,
        () => true,
        () => false
    );
}

function parseEpochValue(input: unknown): Date | null {
    if (input instanceof Date) {
        return Number.isNaN(input.getTime()) ? null : input;
    }

    if (typeof input === 'number' && Number.isFinite(input)) {
        const epochMs = input < 1e12 ? input * 1000 : input;
        const date = new Date(epochMs);
        return Number.isNaN(date.getTime()) ? null : date;
    }

    if (typeof input === 'string') {
        const trimmed = input.trim();
        if (!trimmed) return null;
        if (/^\d+$/.test(trimmed)) {
            const numeric = Number(trimmed);
            if (!Number.isFinite(numeric)) return null;
            const epochMs = numeric < 1e12 ? numeric * 1000 : numeric;
            const date = new Date(epochMs);
            return Number.isNaN(date.getTime()) ? null : date;
        }
        const date = new Date(trimmed);
        return Number.isNaN(date.getTime()) ? null : date;
    }

    return null;
}

export function DateDisplay({
    value,
    fallback = '—',
    className,
    updateIntervalMs = 30_000,
    addSuffix = true,
    title = true
}: DateDisplayProps) {
    const parsed = parseEpochValue(value);
    const hydrated = useHydrated();
    const [, setTick] = useState(0);

    useEffect(() => {
        if (!parsed) return;
        const id = window.setInterval(() => {
            setTick((prev) => prev + 1);
        }, updateIntervalMs);
        return () => window.clearInterval(id);
    }, [parsed, updateIntervalMs]);

    if (!parsed) {
        return <span className={className}>{fallback}</span>;
    }

    // The time since renders on the server too: both clocks agree to its bucket, so the visible
    // text does not change on hydration. A load that crosses a bucket boundary is the expected
    // timestamp mismatch React suppresses below. The reader's own locale and time zone exist only
    // in the browser, so the title waits for hydration.
    const display = formatDistanceToNow(parsed, { addSuffix });
    const dateTime = parsed.toISOString();
    const titleText = title && hydrated ? parsed.toLocaleString() : undefined;

    return (
        <time className={className} dateTime={dateTime} title={titleText} suppressHydrationWarning>
            {display}
        </time>
    );
}
