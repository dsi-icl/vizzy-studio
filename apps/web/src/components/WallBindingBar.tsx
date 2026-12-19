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

import {
    answeredRequest,
    BindAnnouncer,
    bindOutcomeAnnouncement,
    BindPendingBar,
    bindStartAnnouncement
} from '~/components/BindPendingBar';
import { StopPresentationDialog } from '~/components/StopPresentationDialog';
import { useWalls, WallPickerPopover } from '~/components/WallPicker';
import type { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import { takeoverDeadline } from '~/lib/takeoverClock';

interface WallBindingBarProps {
    engine:
        | (Pick<
              EditorEngine,
              'bindWall' | 'getLastBindRequestId' | 'onBindOverride' | 'withdrawBindRequest'
          > & {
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
    /** The request sent; `clock` arrives once the server has asked the room (decision 93). */
    const [bindPending, setBindPending] = useState<{
        requestId: string;
        wallId: string;
        clock?: { deadline: number; window: number };
        /** Who was asked: the room's Gallery, or an operator for a signage wall (GAL-66). */
        approver?: 'room' | 'operator';
        loopName?: string;
    } | null>(null);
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
    /** An administrator's stop of someone else's presentation, then the offer to show (102). */
    const [override, setOverride] = useState<{
        wallId: string;
        name: string;
        stopped: boolean;
    } | null>(null);
    /** Heard once when the room is asked and once with the answer, never per second (GAL-45). */
    const [announcement, setAnnouncement] = useState('');
    const ignoredBindRequestIdsRef = useRef<Set<string>>(new Set());
    /** A request whose bar the wall's binding closed before its answer came. */
    const overtakenRef = useRef<typeof bindPending>(null);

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

    // Withdraw the request on the server; the room's prompt goes at once (decision 93).
    const cancelPendingBind = () => {
        if (bindPending) {
            ignoredBindRequestIdsRef.current.add(bindPending.requestId);
            engine?.withdrawBindRequest(bindPending.requestId, bindPending.wallId);
            if (bindPending.clock)
                setAnnouncement(
                    bindOutcomeAnnouncement('cancelled', bindPending.approver ?? 'room')
                );
        }
        setBindPending(null);
    };

    useEffect(() => {
        if (!engine) return;
        return engine.onBindOverride((result) => {
            if (ignoredBindRequestIdsRef.current.has(result.requestId)) return;
            const request = answeredRequest(result.requestId, bindPending, overtakenRef.current);
            if (!request) return;
            if (result.type === 'bind_override_pending') {
                if (!bindPending) return;
                const clock = takeoverDeadline(result, Date.now());
                setAnnouncement(
                    bindStartAnnouncement(
                        walls.find((w) => w.wallId === bindPending.wallId)?.name ??
                            bindPending.wallId,
                        result.approver,
                        clock.window
                    )
                );
                setBindPending((prev) =>
                    prev?.requestId === result.requestId
                        ? { ...prev, clock, approver: result.approver, loopName: result.loopName }
                        : prev
                );
                return;
            }

            overtakenRef.current = null;
            const approver = request.approver ?? 'room';
            const say = (outcome: Parameters<typeof bindOutcomeAnnouncement>[0]) => {
                const message = bindOutcomeAnnouncement(outcome, approver, request.loopName);
                setAnnouncement(message);
                return message;
            };
            if (result.allow) {
                setBindPending(null);
                setLastBindAttempt((prev) => (prev ? { ...prev, denied: false } : prev));
                if (result.reason === 'approved') toast.success(say('approved'));
                else if (result.reason === 'no_gallery') toast.info(say('no_gallery'));
                return;
            }

            setBindPending(null);
            const at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            setLastBindAttempt((prev) => (prev ? { ...prev, denied: true, at } : prev));
            if (result.reason === 'timeout') toast.error(say('timeout'));
            else if (result.reason === 'denied') toast.error(say('denied'));
            else if (result.reason === 'withdrawn') toast.error(say('withdrawn'));
            else if (result.reason === 'unknown_wall') toast.error('This wall no longer exists.');
            else toast.error(say('failed'));
        });
    }, [engine, bindPending, walls]);

    useEffect(() => {
        if (boundWallId) {
            // The answer to this request may still be on its way: keep it to say how it ended.
            if (bindPending) overtakenRef.current = bindPending;
            setBindPending(null);
            setLastBindAttempt((prev) => (prev ? { ...prev, denied: false } : prev));
        }
    }, [boundWallId]);

    // Visibility deliberately does not depend on `boundWallId`, which only arrives once
    // the socket has hydrated and the slide is in place. Gating on it made the button
    // appear and then vanish on every reconnect.
    if (wallsLoading || walls.length === 0) return null;
    const wallName = (id: string) => walls.find((w) => w.wallId === id)?.name ?? id;
    const announcer = <BindAnnouncer message={announcement} />;

    if (boundWallId) {
        return (
            <>
                {announcer}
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
                    description="The wall is cleared. Your edits stay here."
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
            <>
                {announcer}
                <BindPendingBar
                    clock={bindPending.clock}
                    onCancel={cancelPendingBind}
                    label={
                        !bindPending.clock
                            ? 'Connecting to ' + wallName(bindPending.wallId) + '…'
                            : bindPending.approver === 'operator'
                              ? 'Waiting for an operator to approve ' + wallName(bindPending.wallId)
                              : 'Asking the room on ' + wallName(bindPending.wallId)
                    }
                />
            </>
        );
    }

    return (
        <div className="flex min-w-0 items-center gap-2">
            {announcer}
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
                onStop={(wall) => setOverride({ ...wall, stopped: false })}
                trigger={
                    <Button variant="outline" className="shrink-0" title="Show on wall">
                        <MonitorIcon />
                        <span className="max-xl:sr-only">Show on wall</span>
                        <CaretDownIcon />
                    </Button>
                }
            />
            {override ? (
                <>
                    <StopPresentationDialog
                        wallId={override.wallId}
                        wallName={override.name}
                        via="studio"
                        open={!override.stopped}
                        onOpenChange={(open) => !open && !override.stopped && setOverride(null)}
                        onStopped={() => setOverride({ ...override, stopped: true })}
                    />
                    <ConfirmDialog
                        open={override.stopped}
                        onOpenChange={(open) => !open && setOverride(null)}
                        title={`Show your project on ${override.name}?`}
                        description="The wall shows nothing now. Show this slide there, or leave it dark."
                        confirmLabel="Show it"
                        onConfirm={() => {
                            const wallId = override.wallId;
                            setOverride(null);
                            handleWallSelect(wallId);
                        }}
                    />
                </>
            ) : null}
        </div>
    );
}
