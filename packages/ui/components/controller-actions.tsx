'use client';

import {
    ArrowClockwiseIcon,
    ArrowsInSimpleIcon,
    CircleNotchIcon,
    StopIcon
} from '@phosphor-icons/react';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';

/**
 * The Gallery embeds the standard controller (`/controller?l=gallery`) in a frame. Its side bar
 * posts these actions to the Gallery, which owns the presentation: `{ type, action }`.
 */
export const GALLERY_CONTROLLER_MESSAGE = 'vizzy:gallery-controller';
export type GalleryControllerAction = 'minimise' | 'refresh' | 'end';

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

/**
 * Hold to end (decision 9): a 1.2 s press, shown by a ring filling round the button. Letting go
 * early cancels. Space and Enter hold it from the keyboard. The hidden *End presentation now*
 * button ends at once for assistive technology; it appears when focused.
 */
function HoldToEnd({ onEnd, disabled }: { onEnd: () => void; disabled?: boolean }) {
    const [progress, setProgress] = React.useState(0);
    const frame = React.useRef<number | null>(null);
    const startedAt = React.useRef<number | null>(null);
    const done = React.useRef(false);
    const onEndRef = React.useRef(onEnd);
    React.useEffect(() => {
        onEndRef.current = onEnd;
    }, [onEnd]);

    const stop = React.useCallback(() => {
        if (frame.current !== null) cancelAnimationFrame(frame.current);
        frame.current = null;
        startedAt.current = null;
        setProgress(0);
    }, []);
    React.useEffect(() => stop, [stop]);

    const start = React.useCallback(() => {
        if (disabled || startedAt.current !== null) return;
        done.current = false;
        startedAt.current = performance.now();
        const tick = (now: number) => {
            if (startedAt.current === null) return;
            const next = Math.min(1, (now - startedAt.current) / HOLD_TO_END_MS);
            setProgress(next);
            if (next >= 1) {
                if (!done.current) {
                    done.current = true;
                    onEndRef.current();
                }
                frame.current = null;
                startedAt.current = null;
                return;
            }
            frame.current = requestAnimationFrame(tick);
        };
        frame.current = requestAnimationFrame(tick);
    }, [disabled]);

    const radius = 22;
    const circumference = 2 * Math.PI * radius;

    return (
        <ActionSlot label="Hold to end">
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
                    try {
                        event.currentTarget.setPointerCapture(event.pointerId);
                    } catch {
                        // Synthetic or already-released pointers cannot be captured.
                    }
                    start();
                }}
                onPointerUp={stop}
                onPointerCancel={stop}
                onLostPointerCapture={stop}
                onContextMenu={(event) => event.preventDefault()}
                onKeyDown={(event) => {
                    if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
                        event.preventDefault();
                        start();
                    }
                }}
                onKeyUp={(event) => {
                    if (event.key === ' ' || event.key === 'Enter') stop();
                }}
                onBlur={stop}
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
                onClick={() => onEndRef.current()}
                className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:z-10 focus-visible:rounded-ctl focus-visible:bg-raised focus-visible:px-3 focus-visible:py-2 focus-visible:text-ui focus-visible:shadow-pop"
            >
                End presentation now
            </button>
        </ActionSlot>
    );
}

/**
 * The controller side bar's actions (decision 54), the same for every controller, standard or
 * custom: Minimise, Refresh and Hold to end. While Studio holds the wall only Hide is offered.
 * Touch sizes follow decision 53 (48 px).
 */
function ControllerActions({
    onMinimise,
    onRefresh,
    refreshing = false,
    onEnd,
    studioLive = false,
    className
}: {
    onMinimise: () => void;
    onRefresh?: () => void;
    refreshing?: boolean;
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
            <ActionSlot label={studioLive ? 'Hide' : 'Minimise'}>
                <button
                    type="button"
                    aria-label={studioLive ? 'Hide' : 'Minimise'}
                    onClick={onMinimise}
                    className={cn(
                        round,
                        'border-transparent bg-text text-background hover:opacity-90'
                    )}
                >
                    <ArrowsInSimpleIcon />
                </button>
            </ActionSlot>
            {studioLive ? null : (
                <>
                    <ActionSlot label="Refresh">
                        <button
                            type="button"
                            aria-label="Refresh the screens and the controller"
                            disabled={!onRefresh || refreshing}
                            onClick={onRefresh}
                            className={cn(round, 'border-line-2 text-text hover:bg-hover')}
                        >
                            {refreshing ? (
                                <CircleNotchIcon className="animate-spin" />
                            ) : (
                                <ArrowClockwiseIcon />
                            )}
                        </button>
                    </ActionSlot>
                    <HoldToEnd onEnd={() => onEnd?.()} disabled={!onEnd} />
                </>
            )}
        </div>
    );
}

export { ControllerActions, HoldToEnd };
