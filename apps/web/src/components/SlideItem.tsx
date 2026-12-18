import {
    ArrowDownIcon,
    ArrowUpIcon,
    CodeIcon,
    CopyIcon,
    DotsThreeIcon,
    PencilSimpleIcon,
    TrashIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { cn } from '@repo/ui/lib/utils';
import { useEffect, useRef, useState } from 'react';

import type { Slide } from '~/lib/types';

interface SlideItemProps {
    slide: Slide;
    /** The slide's place in the rail, from 1. */
    n?: number;
    isSelected: boolean;
    isActive: boolean;
    onCopySlide?: (slide: Slide) => void;
    onRenameSlide?: (slideId: string, name: string) => void;
    onDeleteSlide?: (slideId: string) => void;
    /** Move the slide one place earlier (-1) or later (1); the keyboard path for reordering. */
    onMove?: (slideId: string, by: -1 | 1) => void;
    canDelete?: boolean;
    isFirst?: boolean;
    isLast?: boolean;
}

/**
 * A row of the slide rail (prototype `VK.slideRail`): its number, title, and the screen program
 * with its cue. The row menu (⋯, or right-click) has Duplicate, Rename, Move earlier, Move later
 * and Delete; it shows on the current slide, on hover, focus and touch (touch-adaptive controls).
 */
export function SlideItem({
    slide,
    n,
    isSelected,
    isActive,
    onCopySlide,
    onRenameSlide,
    onDeleteSlide,
    onMove,
    canDelete = true,
    isFirst,
    isLast
}: SlideItemProps) {
    const [editing, setEditing] = useState(false);
    const [editValue, setEditValue] = useState(slide.name);
    const [menu, setMenu] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (editing) {
            inputRef.current?.focus();
            inputRef.current?.select();
        }
    }, [editing]);

    const commitRename = () => {
        const trimmed = editValue.trim();
        setEditing(false);
        if (trimmed && trimmed !== slide.name) {
            onRenameSlide?.(slide.id, trimmed);
        }
    };
    const rename = () => {
        setEditValue(slide.name);
        setEditing(true);
    };
    const hasMenu = !!(onCopySlide || onRenameSlide || onDeleteSlide || onMove);

    return (
        <div
            aria-current={isActive || undefined}
            onContextMenu={(e) => {
                if (!hasMenu) return;
                e.preventDefault();
                setMenu(true);
            }}
            className={cn(
                'reveal-host flex min-h-control items-start gap-2 rounded-ctl border py-1.5 pr-1 pl-2 touch-only:min-h-touch',
                isSelected && !isActive
                    ? 'border-accent bg-accent-bg'
                    : isActive
                      ? 'border-accent bg-press'
                      : 'border-transparent hover:bg-hover'
            )}
        >
            {n !== undefined && (
                <span className="w-5 shrink-0 pt-px text-right font-mono text-text-3">{n}</span>
            )}
            {editing ? (
                <input
                    ref={inputRef}
                    aria-label="Slide title"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') commitRename();
                        if (e.key === 'Escape') setEditing(false);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="h-7 min-w-0 flex-1 rounded-ctl border border-accent bg-field px-1.5 outline-none"
                />
            ) : (
                <div
                    className="min-w-0 flex-1"
                    onDoubleClick={(e) => {
                        if (!onRenameSlide) return;
                        e.stopPropagation();
                        rename();
                    }}
                >
                    <span className={cn('block truncate', isActive && 'font-semibold')}>
                        {slide.name}
                    </span>
                    {slide.program?.kind === 'slide' && (
                        <span className="flex min-w-0 items-center gap-1 text-text-2">
                            <CodeIcon aria-hidden className="size-3.5 shrink-0" />
                            <span className="truncate font-mono">
                                {slide.program.name}
                                {slide.program.cue ? ' · ' + slide.program.cue : ''}
                            </span>
                        </span>
                    )}
                </div>
            )}
            {!editing && hasMenu && (
                <DropdownMenu open={menu} onOpenChange={setMenu}>
                    <DropdownMenuTrigger
                        render={
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                className="reveal shrink-0 touch-only:size-touch"
                                data-on={isActive || undefined}
                                aria-label={`Actions for ${slide.name}`}
                                onClick={(e) => e.stopPropagation()}
                                onPointerDown={(e) => e.stopPropagation()}
                            />
                        }
                    >
                        <DotsThreeIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-48">
                        {onCopySlide && (
                            <DropdownMenuItem onClick={() => onCopySlide(slide)}>
                                <CopyIcon /> Duplicate
                            </DropdownMenuItem>
                        )}
                        {onRenameSlide && (
                            <DropdownMenuItem onClick={rename}>
                                <PencilSimpleIcon /> Rename
                            </DropdownMenuItem>
                        )}
                        {onMove && (
                            <>
                                <DropdownMenuItem
                                    disabled={isFirst}
                                    onClick={() => onMove(slide.id, -1)}
                                >
                                    <ArrowUpIcon /> Move earlier
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    disabled={isLast}
                                    onClick={() => onMove(slide.id, 1)}
                                >
                                    <ArrowDownIcon /> Move later
                                </DropdownMenuItem>
                            </>
                        )}
                        {onDeleteSlide && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                    variant="destructive"
                                    disabled={!canDelete}
                                    onClick={() => onDeleteSlide(slide.id)}
                                >
                                    <TrashIcon /> Delete
                                </DropdownMenuItem>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
        </div>
    );
}
