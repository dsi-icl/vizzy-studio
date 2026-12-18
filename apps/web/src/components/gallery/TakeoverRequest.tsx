import { BroadcastIcon, UserIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useEffect, useState } from 'react';

/**
 * Studio asks for this wall (decision 5): the room approves within the window or the request lapses
 * silently (decision 45). *Keep* is the default; nothing behind the card can be closed meanwhile.
 */
export function TakeoverRequest({
    requester,
    replaces,
    expiresAt,
    onDecide
}: {
    /** The requester's name; room devices never show an email (GAL-45). */
    requester: string | null;
    replaces: string | null;
    expiresAt: number;
    onDecide: (allow: boolean) => void;
}) {
    const [now, setNow] = useState(() => Date.now());
    // The server owns the window (decisions 25 and 38); the ring spans what was left on arrival.
    const [windowMs] = useState(() => Math.max(1, expiresAt - Date.now()));
    useEffect(() => {
        const id = window.setInterval(() => setNow(Date.now()), 250);
        return () => window.clearInterval(id);
    }, []);
    const left = Math.max(0, expiresAt - now);
    const seconds = Math.ceil(left / 1000);
    const fraction = Math.min(1, left / windowMs);
    const radius = 34;
    const circumference = 2 * Math.PI * radius;

    return (
        <div className="fixed inset-0 z-80 grid place-items-center">
            <div className="absolute inset-0 bg-scrim backdrop-blur-sm" />
            <section
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="takeover-title"
                aria-describedby="takeover-detail"
                className="relative w-[min(36rem,calc(100vw-2rem))] rounded-box bg-raised p-6 text-text shadow-pop"
            >
                <div className="flex items-center gap-5">
                    <div className="relative grid size-20 shrink-0 place-items-center">
                        <svg
                            viewBox="0 0 80 80"
                            className="absolute inset-0 -rotate-90"
                            aria-hidden
                        >
                            <circle
                                cx="40"
                                cy="40"
                                r={radius}
                                fill="none"
                                strokeWidth="4"
                                className="stroke-line-2"
                            />
                            <circle
                                cx="40"
                                cy="40"
                                r={radius}
                                fill="none"
                                strokeWidth="4"
                                strokeLinecap="round"
                                strokeDasharray={circumference}
                                strokeDashoffset={circumference * (1 - fraction)}
                                className="stroke-text transition-[stroke-dashoffset] duration-250 ease-linear"
                            />
                        </svg>
                        <span className="grid size-12 place-items-center rounded-full bg-hover">
                            <UserIcon className="size-6 text-text-2" />
                        </span>
                        <span
                            className="absolute -bottom-1 rounded-full bg-raised px-1.5 text-xs font-semibold tabular-nums"
                            aria-live="off"
                        >
                            {seconds} s
                        </span>
                    </div>
                    <div className="min-w-0">
                        <h2 id="takeover-title" className="text-title font-semibold">
                            {requester ?? 'Someone'} wants the wall
                        </h2>
                        <p
                            id="takeover-detail"
                            className="mt-1 flex items-start gap-2 text-ui text-text-2"
                        >
                            <BroadcastIcon className="mt-0.5 size-4 shrink-0" />
                            <span>
                                Their live draft replaces {replaces ?? 'what is showing'}. Lapses
                                after {Math.round(windowMs / 1000)} s.
                            </span>
                        </p>
                    </div>
                </div>
                <div className="mt-6 grid grid-cols-2 gap-3">
                    <Button size="touch" autoFocus onClick={() => onDecide(false)}>
                        Keep
                    </Button>
                    <Button size="touch" variant="secondary" onClick={() => onDecide(true)}>
                        Allow
                    </Button>
                </div>
            </section>
        </div>
    );
}
