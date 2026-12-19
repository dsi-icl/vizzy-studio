'use client';

import { ArrowClockwiseIcon, ArrowsInSimpleIcon, StopIcon } from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

/**
 * The Gallery embeds the standard controller (`/controller?l=gallery`) in a frame. Its side bar
 * posts these actions to the Gallery, which owns the presentation: `{ type, action }`.
 */
export const GALLERY_CONTROLLER_MESSAGE = 'vizzy:gallery-controller';
export type GalleryControllerAction = 'minimise' | 'end';

/** How long Hold to end must be held (decision 9). */
export const HOLD_TO_END_MS = 1200;

const round =
    'relative grid size-touch place-items-center rounded-full border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-5';

function ActionSlot({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col items-center gap-1.5">
            {children}
            <span aria-hidden className="truncate text-xs text-text-2">
                {label}
            </span>
        </div>
    );
}

/** How long the hidden *End presentation now* stays armed after its first press (GAL-38). */
export const END_NOW_ARMED_MS = 5000;
/** How long the hint after a short tap stays (flow review #16). */
const TAP_HINT_MS = 2500;

/**
 * Hold to end (decisions 9 and 54, GAL-36): a 1.2 s press, shown by a ring filling round the
 * button. Letting go early cancels and says how it works. The press belongs to the pointer that
 * started it: a second finger neither restarts nor cancels it. Space and Enter hold it from the
 * keyboard. The hidden *End presentation now* button serves assistive technology: the first press
 * arms it for 5 s, the second ends (GAL-38).
 */
function HoldToEnd({ onEnd, disabled }: { onEnd: () => void; disabled?: boolean }) {
    const [progress, setProgress] = React.useState(0);
    const [announcement, setAnnouncement] = React.useState('');
    const [hint, setHint] = React.useState(false);
    const [armed, setArmed] = React.useState(false);
    const frame = React.useRef<number | null>(null);
    const startedAt = React.useRef<number | null>(null);
    /** The pointer holding the button, or `key` for Space and Enter. */
    const holder = React.useRef<number | 'key' | null>(null);
    const done = React.useRef(false);
    const hintTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const armTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
    const onEndRef = React.useRef(onEnd);
    React.useEffect(() => {
        onEndRef.current = onEnd;
    }, [onEnd]);

    const end = React.useCallback(() => {
        setAnnouncement('Ended');
        onEndRef.current();
    }, []);

    const reset = React.useCallback(() => {
        if (frame.current !== null) cancelAnimationFrame(frame.current);
        frame.current = null;
        startedAt.current = null;
        holder.current = null;
        setProgress(0);
    }, []);
    React.useEffect(
        () => () => {
            reset();
            if (hintTimer.current) clearTimeout(hintTimer.current);
            if (armTimer.current) clearTimeout(armTimer.current);
        },
        [reset]
    );

    /** Let go: only the holder's release counts. Early, it springs back and says how it works. */
    const release = React.useCallback(
        (who: number | 'key') => {
            if (holder.current !== who) return;
            const early = startedAt.current !== null && !done.current;
            reset();
            if (!early) return;
            setAnnouncement('Press and hold to end');
            setHint(true);
            if (hintTimer.current) clearTimeout(hintTimer.current);
            hintTimer.current = setTimeout(() => setHint(false), TAP_HINT_MS);
        },
        [reset]
    );

    const start = React.useCallback(
        (who: number | 'key') => {
            if (disabled || holder.current !== null) return;
            holder.current = who;
            done.current = false;
            setHint(false);
            setAnnouncement('Ending… release to cancel');
            startedAt.current = performance.now();
            const tick = (now: number) => {
                if (startedAt.current === null) return;
                const next = Math.min(1, (now - startedAt.current) / HOLD_TO_END_MS);
                setProgress(next);
                if (next >= 1) {
                    if (!done.current) {
                        done.current = true;
                        end();
                    }
                    frame.current = null;
                    startedAt.current = null;
                    holder.current = null;
                    return;
                }
                frame.current = requestAnimationFrame(tick);
            };
            frame.current = requestAnimationFrame(tick);
        },
        [disabled, end]
    );

    const endNow = () => {
        if (!armed) {
            setArmed(true);
            setAnnouncement('Press again to end the presentation for the room');
            if (armTimer.current) clearTimeout(armTimer.current);
            armTimer.current = setTimeout(() => setArmed(false), END_NOW_ARMED_MS);
            return;
        }
        if (armTimer.current) clearTimeout(armTimer.current);
        setArmed(false);
        end();
    };

    const radius = 22;
    const circumference = 2 * Math.PI * radius;

    return (
        <ActionSlot label={hint ? 'Press and hold to end' : 'Hold to end'}>
            <button
                type="button"
                disabled={disabled}
                aria-label="Hold to end the presentation"
                className={cn(
                    round,
                    'touch-none border-line-2 text-text select-none hover:bg-hover',
                    progress > 0 && 'bg-press'
                )}
                onPointerDown={(event) => {
                    if (holder.current !== null) return;
                    try {
                        event.currentTarget.setPointerCapture(event.pointerId);
                    } catch {
                        // Synthetic or already-released pointers cannot be captured.
                    }
                    start(event.pointerId);
                }}
                onPointerUp={(event) => release(event.pointerId)}
                onPointerCancel={(event) => release(event.pointerId)}
                onLostPointerCapture={(event) => release(event.pointerId)}
                onContextMenu={(event) => event.preventDefault()}
                onKeyDown={(event) => {
                    if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
                        event.preventDefault();
                        start('key');
                    }
                }}
                onKeyUp={(event) => {
                    if (event.key === ' ' || event.key === 'Enter') release('key');
                }}
                onBlur={() => {
                    if (holder.current !== null) release(holder.current);
                }}
            >
                <svg
                    viewBox="0 0 48 48"
                    aria-hidden
                    className="pointer-events-none absolute -inset-px size-[calc(100%+2px)]! -rotate-90"
                >
                    <circle
                        cx="24"
                        cy="24"
                        r={radius}
                        fill="none"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={circumference * (1 - progress)}
                        className={cn('stroke-err', progress === 0 && 'opacity-0')}
                    />
                </svg>
                <StopIcon weight="fill" />
            </button>
            <button
                type="button"
                disabled={disabled}
                onClick={endNow}
                className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:z-10 focus-visible:rounded-ctl focus-visible:bg-raised focus-visible:px-3 focus-visible:py-2 focus-visible:text-ui focus-visible:shadow-pop"
            >
                End presentation now
            </button>
            <span aria-live="polite" className="sr-only">
                {announcement}
            </span>
        </ActionSlot>
    );
}

/**
 * The controller side bar's actions (decision 54), the same for every controller, standard or
 * custom: Minimise and Hold to end. While Studio holds the wall only Hide is offered. Inside the
 * Gallery, refreshing the wall's screens lives in its device menu (decision 94). The standalone
 * controller page has no Gallery to minimise to: that place stays empty, and Refresh and Hold to
 * end follow it (decision 98). Touch sizes follow decision 53 (48 px).
 */
function ControllerActions({
    onMinimise,
    onRefresh,
    onEnd,
    studioLive = false,
    className
}: {
    /** Absent on the standalone page, which keeps the place empty. */
    onMinimise?: () => void;
    /** The standalone page's *Refresh*: reload this wall's screens (decision 98). */
    onRefresh?: () => void;
    onEnd?: () => void;
    studioLive?: boolean;
    className?: string;
}) {
    return (
        <div
            data-slot="controller-actions"
            className={cn(
                'relative grid shrink-0 auto-cols-fr grid-flow-col gap-2 border-t border-line px-2 pt-3 pb-1',
                className
            )}
        >
            {onMinimise ? (
                <ActionSlot label={studioLive ? 'Hide' : 'Minimise'}>
                    <button
                        type="button"
                        aria-label={studioLive ? 'Hide' : 'Minimise'}
                        onClick={onMinimise}
                        className={cn(round, 'border-transparent bg-text text-bg hover:opacity-90')}
                    >
                        <ArrowsInSimpleIcon />
                    </button>
                </ActionSlot>
            ) : (
                <span aria-hidden />
            )}
            {onRefresh && !studioLive ? (
                <ActionSlot label="Refresh">
                    <button
                        type="button"
                        aria-label="Refresh screens"
                        onClick={onRefresh}
                        className={cn(round, 'border-line-2 text-text hover:bg-hover')}
                    >
                        <ArrowClockwiseIcon />
                    </button>
                </ActionSlot>
            ) : null}
            {studioLive ? null : <HoldToEnd onEnd={() => onEnd?.()} disabled={!onEnd} />}
        </div>
    );
}

export { ControllerActions, HoldToEnd };
