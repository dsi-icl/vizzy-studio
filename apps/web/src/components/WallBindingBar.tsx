import {
    BroadcastIcon,
    CaretDownIcon,
    MonitorIcon,
    WarningCircleIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useWalls, WallPickerPopover } from '~/components/WallPicker';
import type { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';

interface WallBindingBarProps {
    engine:
        | (Pick<EditorEngine, 'bindWall' | 'getLastBindRequestId' | 'onBindOverrideResult'> & {
              unbindWall: (wall?: string) => void;
          })
        | null;
    target?: {
        layout: import('@repo/db/schema').StageLayout;
        projectId: string;
        commitId: string;
        activeSlideId: string;
    };
    boundWallId: string | null;
}

export function WallBindingBar({ engine, boundWallId, target }: WallBindingBarProps) {
    const { walls, isLoading: wallsLoading } = useWalls();
    const [bindPending, setBindPending] = useState<{ requestId: string; wallId: string } | null>(
        null
    );
    const [lastBindAttempt, setLastBindAttempt] = useState<{
        wallId: string;
        projectId: string;
        commitId: string;
        slideId: string;
        denied: boolean;
        /** When the room declined or the request lapsed, to say beside *Ask again*. */
        at?: string;
    } | null>(null);
    const [stopping, setStopping] = useState(false);
    const ignoredBindRequestIdsRef = useRef<Set<string>>(new Set());

    const handleWallSelect = (wallId: string) => {
        if (!engine) return;
        const { projectId, commitId, activeSlideId } = target ?? useEditorStore.getState();
        if (!projectId || !commitId || !activeSlideId) return;
        engine.bindWall(wallId, projectId, commitId, activeSlideId);
        const requestId = engine.getLastBindRequestId();
        if (requestId) {
            setBindPending({ requestId, wallId });
            setLastBindAttempt({
                wallId,
                projectId,
                commitId,
                slideId: activeSlideId,
                denied: false
            });
        }
    };

    const handleWallUnbind = () => {
        if (!engine) return;
        engine.unbindWall(boundWallId ?? undefined);
        if (!target) useEditorStore.setState({ boundWallId: null });
        setBindPending(null);
    };

    const retryWallBind = () => {
        if (!engine || !lastBindAttempt) return;
        engine.bindWall(
            lastBindAttempt.wallId,
            lastBindAttempt.projectId,
            lastBindAttempt.commitId,
            lastBindAttempt.slideId
        );
        const requestId = engine.getLastBindRequestId();
        if (requestId) {
            setBindPending({ requestId, wallId: lastBindAttempt.wallId });
            setLastBindAttempt((prev) => (prev ? { ...prev, denied: false } : prev));
        }
    };

    const cancelPendingBind = () => {
        if (bindPending) {
            ignoredBindRequestIdsRef.current.add(bindPending.requestId);
        }
        setBindPending(null);
    };

    useEffect(() => {
        if (!engine) return;
        return engine.onBindOverrideResult((result) => {
            if (ignoredBindRequestIdsRef.current.has(result.requestId)) return;
            if (!bindPending || bindPending.requestId !== result.requestId) return;

            if (result.allow) {
                setBindPending(null);
                setLastBindAttempt((prev) => (prev ? { ...prev, denied: false } : prev));
                if (result.reason === 'approved') {
                    toast.success('The room said yes. You are live.');
                }
                return;
            }

            setBindPending(null);
            const at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            setLastBindAttempt((prev) => (prev ? { ...prev, denied: true, at } : prev));
            if (result.reason === 'timeout') {
                toast.error('Nobody in the room answered within 20 seconds.');
            } else if (result.reason === 'denied') {
                toast.error('The room declined.');
            } else if (result.reason === 'unknown_wall') {
                toast.error('This wall no longer exists.');
            } else {
                toast.error('Could not ask the room. Try again.');
            }
        });
    }, [engine, bindPending]);

    useEffect(() => {
        if (boundWallId) {
            setBindPending(null);
            setLastBindAttempt((prev) => (prev ? { ...prev, denied: false } : prev));
        }
    }, [boundWallId]);

    // Visibility deliberately does not depend on `boundWallId`, which only arrives once
    // the socket has hydrated and the slide is in place. Gating on it made the button
    // appear and then vanish on every reconnect.
    if (wallsLoading || walls.length === 0) return null;
    const wallName = (id: string) => walls.find((w) => w.wallId === id)?.name ?? id;

    if (boundWallId) {
        return (
            <>
                <div
                    role="status"
                    className="flex min-w-0 items-center gap-2 rounded-ctl border border-signal-frame bg-signal-bg py-1 pr-1 pl-3 text-signal"
                >
                    <BroadcastIcon className="size-4 shrink-0" aria-hidden />
                    <span className="truncate font-semibold">LIVE on {wallName(boundWallId)}</span>
                    <span className="truncate max-xl:hidden">The room sees your edits</span>
                    <Button
                        variant="signal"
                        size="sm"
                        className="shrink-0"
                        onClick={() => setStopping(true)}
                    >
                        Stop live
                    </Button>
                </div>
                <ConfirmDialog
                    open={stopping}
                    onOpenChange={setStopping}
                    title={`Stop live on ${wallName(boundWallId)}?`}
                    description="The wall goes back to what it showed before. Your edits stay here."
                    confirmLabel="Stop live"
                    onConfirm={() => {
                        setStopping(false);
                        handleWallUnbind();
                    }}
                />
            </>
        );
    }

    if (bindPending) {
        return (
            <div
                role="status"
                className="flex min-w-0 items-center gap-2 rounded-ctl border border-line-2 py-1 pr-1 pl-3"
            >
                <Countdown key={bindPending.requestId} seconds={TAKEOVER_SECONDS} />
                <span className="truncate">Asking the room on {wallName(bindPending.wallId)}</span>
                <Button variant="ghost" size="sm" className="shrink-0" onClick={cancelPendingBind}>
                    Cancel
                </Button>
            </div>
        );
    }

    return (
        <div className="flex min-w-0 items-center gap-2">
            {lastBindAttempt?.denied ? (
                <span role="status" className="flex min-w-0 items-center gap-1.5 text-warn">
                    <WarningCircleIcon className="size-4 shrink-0" aria-hidden />
                    <span className="truncate">
                        Not shown on {wallName(lastBindAttempt.wallId)}
                        {lastBindAttempt.at ? ' · ' + lastBindAttempt.at : ''}
                    </span>
                    <Button variant="ghost" size="sm" className="shrink-0" onClick={retryWallBind}>
                        Ask again
                    </Button>
                </span>
            ) : null}
            <WallPickerPopover
                layout={target?.layout}
                onSelect={handleWallSelect}
                trigger={
                    <Button variant="outline" className="shrink-0" title="Show on wall">
                        <MonitorIcon />
                        <span className="max-xl:sr-only">Show on wall</span>
                        <CaretDownIcon />
                    </Button>
                }
            />
        </div>
    );
}

/** The room's fixed 20 s to answer a takeover (decisions 5, 25, 38), as a shrinking ring. */
const TAKEOVER_SECONDS = 20;

function Countdown({ seconds }: { seconds: number }) {
    const [left, setLeft] = useState(seconds);
    useEffect(() => {
        const timer = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
        return () => clearInterval(timer);
    }, []);
    const c = 2 * Math.PI * 8;
    return (
        <span
            role="timer"
            aria-label={`Lapses in ${left} seconds`}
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
                    className="stroke-accent transition-[stroke-dashoffset] duration-1000 ease-linear"
                    strokeWidth="2"
                    strokeDasharray={c}
                    strokeDashoffset={c * (1 - left / seconds)}
                />
            </svg>
            <span className="font-mono text-[10px]">{left}</span>
        </span>
    );
}
