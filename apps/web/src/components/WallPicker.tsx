import { CircleNotchIcon, MonitorIcon, XIcon } from '@phosphor-icons/react';
import { useAuth } from '@repo/auth/tanstack/hooks';
import { type StageLayout } from '@repo/db/schema';
import { Button } from '@repo/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@repo/ui/components/popover';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { useEditorStore } from '~/lib/editorStore';
import { describeLayout, previewChoice } from '~/lib/previewChoice';
import { canBindWall } from '~/lib/signageAccess';
import { wallsQueryOptions } from '~/server/walls.queries';

/**
 * Every wall is listed, previewable or not, and the ones that cannot be bound are
 * shown disabled with a reason. Filtering them out instead made the picker's
 * visibility depend on data that arrives after the socket hydrates, which flashed the
 * toolbar icon in and out on reconnect. `$listWalls` already returns every wall to any
 * authenticated user, so nothing is disclosed by rendering them.
 */
export function useWalls() {
    const { user } = useAuth();
    const { data, isLoading } = useQuery(wallsQueryOptions());
    const walls = useMemo(
        () =>
            (data ?? []).map((wall) => ({ ...wall, livePreviewAllowed: canBindWall(user, wall) })),
        [data, user]
    );
    return { walls, isLoading };
}

function WallList({
    onSelect,
    layout
}: {
    layout?: StageLayout;
    onSelect: (wallId: string) => void;
}) {
    const { walls, isLoading } = useWalls();
    const [offlineId, setOfflineId] = useState<string | null>(null);
    const stageLayout = useEditorStore((s) => s.stageLayout);

    if (isLoading) {
        return (
            <div className="flex items-center justify-center py-4">
                <CircleNotchIcon size={20} className="animate-spin text-muted-foreground" />
            </div>
        );
    }

    if (walls.length === 0) {
        return (
            <div className="py-4 text-center text-xs text-muted-foreground">No walls available</div>
        );
    }

    return (
        <div className="flex flex-col gap-1">
            <div className="px-2 py-1 text-xs text-muted-foreground">
                Current stage · {describeLayout(layout ?? stageLayout)}
            </div>
            {walls.map((wall) => {
                const { connectedNodes } = wall;
                const { status, reason } = previewChoice(layout ?? stageLayout, wall);
                const confirmOffline = connectedNodes === 0 && offlineId === wall.wallId;
                return (
                    <button
                        type="button"
                        key={wall.id}
                        disabled={Boolean(reason)}
                        onClick={() => {
                            if (connectedNodes === 0 && !confirmOffline) {
                                setOfflineId(wall.wallId);
                                return;
                            }
                            onSelect(wall.wallId);
                        }}
                        className="flex items-center justify-between rounded-md px-2 py-1.5 text-left text-sm transition-colors not-disabled:cursor-pointer not-disabled:hover:bg-hover disabled:opacity-50"
                    >
                        <div>
                            <div className="font-medium">{wall.name}</div>
                            <div className="text-xs text-muted-foreground">
                                {status}
                                {wall.boundProjectId && ' · bound'}
                                {reason && <div>{reason}</div>}
                                {!reason && !wall.allowLivePreview && <div>Manager override</div>}
                                {!reason && connectedNodes === 0 && (
                                    <div>
                                        {confirmOffline
                                            ? 'Click again to bind while offline'
                                            : 'No screens connected'}
                                    </div>
                                )}
                            </div>
                        </div>
                        <MonitorIcon
                            size={16}
                            weight={connectedNodes > 0 ? 'fill' : 'regular'}
                            className={
                                connectedNodes > 0 ? 'text-green-500' : 'text-muted-foreground'
                            }
                        />
                    </button>
                );
            })}
        </div>
    );
}

// ── Popover mode (for toolbar / inline triggers) ─────────────────────────────

interface WallPickerPopoverProps {
    layout?: StageLayout;
    onSelect: (wallId: string) => void;
    /** Rendered as the trigger itself, so it must be a button that forwards its props. */
    trigger?: React.ReactElement;
}

export function WallPickerPopover({ onSelect, trigger, layout }: WallPickerPopoverProps) {
    const [open, setOpen] = useState(false);

    const handleSelect = (wallId: string) => {
        setOpen(false);
        onSelect(wallId);
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    trigger ?? (
                        <Button variant="ghost" size="icon">
                            <MonitorIcon />
                        </Button>
                    )
                }
            />
            <PopoverContent className="w-80 p-2" side="bottom" align="start">
                <WallList layout={layout} onSelect={handleSelect} />
            </PopoverContent>
        </Popover>
    );
}

// ── Overlay mode (for gallery / standalone) ──────────────────────────────────

interface WallPickerOverlayProps {
    onSelect: (wallId: string) => void;
    onClose: () => void;
}

export function WallPicker({ onSelect, onClose }: WallPickerOverlayProps) {
    const handleSelect = (wallId: string) => {
        onSelect(wallId);
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
            <div className="w-72 rounded-xl border border-border bg-card p-4 shadow-lg">
                <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-semibold">Select a wall</h3>
                    <button
                        onClick={onClose}
                        className="cursor-pointer text-muted-foreground hover:text-foreground"
                    >
                        <XIcon size={16} />
                    </button>
                </div>
                <WallList onSelect={handleSelect} />
            </div>
        </div>
    );
}
