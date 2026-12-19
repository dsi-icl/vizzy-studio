import { Button } from '@repo/ui/components/button';
import { useEffect, useState } from 'react';

import { takeoverLeft } from '~/lib/takeoverClock';

export type BindApprover = 'room' | 'operator';
export type BindOutcome =
    | 'approved'
    | 'no_gallery'
    | 'timeout'
    | 'denied'
    | 'withdrawn'
    | 'cancelled'
    | 'failed';

/**
 * What a screen reader hears about a takeover request: once when it starts and once when it ends
 * (GAL-45). The countdown itself is shown, not announced.
 */
export function bindStartAnnouncement(wallName: string, approver: BindApprover, windowMs: number) {
    const wait =
        windowMs > 120_000
            ? `${Math.round(windowMs / 60_000)} minutes`
            : `${Math.round(windowMs / 1000)} s`;
    return approver === 'operator'
        ? `Waiting up to ${wait} for an operator to approve ${wallName}`
        : `Waiting up to ${wait} for the room on ${wallName}`;
}

/**
 * The request an answer belongs to. The wall's binding can reach Studio a moment before the
 * answer and close the bar, yet the answer still says how that request ended (GAL-45, GAL-47).
 * A newer request in progress keeps the bar, so an older answer is not heard over it.
 */
export function answeredRequest<T extends { requestId: string }>(
    requestId: string,
    pending: T | null,
    overtaken: T | null
): T | null {
    if (pending) return pending.requestId === requestId ? pending : null;
    return overtaken?.requestId === requestId ? overtaken : null;
}

export function bindOutcomeAnnouncement(
    outcome: BindOutcome,
    approver: BindApprover,
    loopName?: string
) {
    const operator = approver === 'operator';
    switch (outcome) {
        case 'approved':
            return operator
                ? 'An operator approved. You are live.'
                : 'The room said yes. You are live.';
        case 'no_gallery':
            return 'No Gallery in the room. You go live directly';
        case 'timeout':
            return operator
                ? `No operator answered in 30 minutes. ${loopName ? `The ${loopName} loop` : 'The loop'} keeps playing.`
                : 'Nobody in the room answered within 20 seconds.';
        case 'denied':
            return operator
                ? 'An operator declined. The loop keeps playing.'
                : 'The room declined.';
        case 'withdrawn':
            return 'A newer request for this wall replaced yours.';
        case 'cancelled':
            return 'Request cancelled.';
        case 'failed':
            return 'Could not ask the room. Try again.';
    }
}

/** A polite live region that stays mounted, so the outcome is heard after the bar has gone. */
export function BindAnnouncer({ message }: { message: string }) {
    return (
        <span aria-live="polite" className="sr-only">
            {message}
        </span>
    );
}

/** The request under way: its countdown and Cancel. Not a live region: the ring ticks. */
export function BindPendingBar({
    label,
    clock,
    onCancel
}: {
    label: string;
    clock?: { deadline: number; window: number };
    onCancel: () => void;
}) {
    return (
        <div className="flex min-w-0 items-center gap-2 rounded-ctl border border-line-2 py-1 pr-1 pl-3">
            {clock ? <Countdown clock={clock} /> : null}
            <span className="truncate">{label}</span>
            <Button variant="ghost" size="sm" className="shrink-0" onClick={onCancel}>
                Cancel
            </Button>
        </div>
    );
}

/**
 * The time left on the server's request (decisions 25, 38, 93), as a shrinking ring. Drawn from
 * the server's expiry, so it lapses when the server lapses the request.
 */
export function Countdown({ clock }: { clock: { deadline: number; window: number } }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 250);
        return () => clearInterval(timer);
    }, []);
    const { seconds: left, fraction } = takeoverLeft(clock, now);
    // An operator has 30 minutes (decision 24): count those in minutes.
    const minutes = clock.window > 120_000 ? Math.ceil(left / 60) : null;
    const c = 2 * Math.PI * 8;
    return (
        <span
            role="timer"
            aria-live="off"
            aria-label={
                minutes === null ? `Lapses in ${left} seconds` : `Lapses in ${minutes} minutes`
            }
            className="relative inline-flex size-6 shrink-0 items-center justify-center"
        >
            <svg viewBox="0 0 20 20" className="absolute inset-0 size-6 -rotate-90" aria-hidden>
                <circle
                    cx="10"
                    cy="10"
                    r="8"
                    fill="none"
                    className="stroke-line-2"
                    strokeWidth="2"
                />
                <circle
                    cx="10"
                    cy="10"
                    r="8"
                    fill="none"
                    className="stroke-accent transition-[stroke-dashoffset] duration-250 ease-linear"
                    strokeWidth="2"
                    strokeDasharray={c}
                    strokeDashoffset={c * (1 - fraction)}
                />
            </svg>
            <span className="font-mono text-[10px]">{minutes === null ? left : minutes + 'm'}</span>
        </span>
    );
}
