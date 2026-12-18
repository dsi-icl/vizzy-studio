import { CodeIcon, DotsThreeIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { cn } from '@repo/ui/lib/utils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ActionId } from '~/lib/editorActions';
import { useEditorRequests } from '~/lib/editorRequests';
import { useEditorStore } from '~/lib/editorStore';
import type { Slide } from '~/lib/types';

import { ActionMenuItem, atPointer, rowMenuEvents } from './editor/ActionMenuItem';

/** The row menu: registry actions on this row's slide (decision 89); null is a separator. */
const SLIDE_ROW_MENU: (ActionId | null)[] = [
    'duplicate-slide',
    'rename-slide',
    'move-slide-earlier',
    'move-slide-later',
    null,
    'delete-slide'
];

interface SlideItemProps {
    slide: Slide;
    /** The slide's place in the rail, from 1. */
    n?: number;
    isSelected: boolean;
    isActive: boolean;
    /** Whether the row has its menu and renames in place; not on the drag overlay. */
    editable?: boolean;
}

/**
 * A row of the slide rail (prototype `VK.slideRail`): its number, title, and the screen program
 * with its cue. The row menu (⋯, or right-click) has Duplicate, Rename, Move earlier, Move later
 * and Delete from the editor's actions (decision 89); it shows on the current slide, on hover, focus and touch (touch-adaptive controls).
 */
export function SlideItem({ slide, n, isSelected, isActive, editable = false }: SlideItemProps) {
    const [editing, setEditing] = useState(false);
    const [editValue, setEditValue] = useState(slide.name);
    const [menu, setMenu] = useState(false);
    // Right-click opens the row menu at the pointer; the ⋯ button opens it at the button.
    const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
    const placement = useMemo(() => pointer && atPointer(pointer.x, pointer.y), [pointer]);
    const inputRef = useRef<HTMLInputElement>(null);
    // While renaming from the row menu, the closing menu must not take focus back from the title field.
    const renaming = useRef(false);

    useEffect(() => {
        if (editing) {
            inputRef.current?.focus();
            inputRef.current?.select();
        }
    }, [editing]);

    const commitRename = () => {
        const trimmed = editValue.trim();
        renaming.current = false;
        setEditing(false);
        if (trimmed && trimmed !== slide.name)
            useEditorStore.getState().renameSlide(slide.id, trimmed);
    };
    const rename = useCallback(() => {
        setEditValue(slide.name);
        renaming.current = true;
        setEditing(true);
    }, [slide.name]);
    // _Rename_ in the row menu runs from the action registry, which asks this row to edit.
    useEffect(
        () =>
            useEditorRequests.subscribe(({ renameSlide }) => {
                if (renameSlide !== slide.id) return;
                useEditorRequests.setState({ renameSlide: null });
                rename();
            }),
        [rename, slide.id]
    );
    const hasMenu = editable;

    return (
        <div
            aria-current={isActive || undefined}
            onContextMenu={(e) => {
                if (!hasMenu) return;
                e.preventDefault();
                setPointer({ x: e.clientX, y: e.clientY });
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
                        if (e.key === 'Escape') {
                            renaming.current = false;
                            setEditing(false);
                        }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="h-7 min-w-0 flex-1 rounded-ctl border border-accent bg-field px-1.5 outline-none"
                />
            ) : (
                <div
                    className="min-w-0 flex-1"
                    onDoubleClick={(e) => {
                        if (!editable) return;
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
            {hasMenu && (
                <DropdownMenu
                    open={menu}
                    onOpenChange={(open) => {
                        if (open) setPointer(null);
                        setMenu(open);
                    }}
                >
                    <DropdownMenuTrigger
                        render={
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                className={cn(
                                    'reveal shrink-0 touch-only:size-touch',
                                    editing && 'hidden'
                                )}
                                data-on={isActive || undefined}
                                aria-label={`Actions for ${slide.name}`}
                                onClick={(e) => e.stopPropagation()}
                                onPointerDown={(e) => e.stopPropagation()}
                            />
                        }
                    >
                        <DotsThreeIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                        align="end"
                        {...placement}
                        className="min-w-48"
                        finalFocus={() => !renaming.current}
                        {...rowMenuEvents}
                    >
                        {SLIDE_ROW_MENU.map((id) =>
                            id === null ? (
                                <DropdownMenuSeparator key="separator" />
                            ) : (
                                <ActionMenuItem key={id} id={id} target={{ slide: slide.id }} />
                            )
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
        </div>
    );
}
