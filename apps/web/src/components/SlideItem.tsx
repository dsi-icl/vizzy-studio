import { CodeIcon, DotsThreeIcon } from '@phosphor-icons/react';
import type { StageLayout } from '@repo/db/schema';
import { Button } from '@repo/ui/components/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@repo/ui/components/tooltip';
import { cn } from '@repo/ui/lib/utils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ActionId } from '~/lib/editorActions';
import { useEditorRequests } from '~/lib/editorRequests';
import { useEditorStore } from '~/lib/editorStore';
import { screenProgramOf, type ScreenProgram, type Slide } from '~/lib/types';

import { ActionMenuItem, atPointer, rowMenuEvents } from './editor/ActionMenuItem';
import { listRowClass } from './listRow';
import { SlideThumb } from './SlideThumb';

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
    /** Chosen with Shift or ⌘ among several: its thumbnail carries a check. */
    picked?: boolean;
    layout: StageLayout;
    /** What the thumbnail draws; unknown layers show a skeleton. */
    layers?: readonly unknown[];
    /** Whether the row has its menu and renames in place; not on the drag overlay. */
    editable?: boolean;
}

/** The slide's accessible name in the rail: its place, title, and what the row marks. */
export function slideRowLabel(slide: Slide, n: number, picked: boolean) {
    const program = screenProgramOf(slide.program);
    return [
        `Slide ${n}: ${slide.name}`,
        program && 'contains code',
        program && `live background ${programLine(program)}`,
        picked && 'selected'
    ]
        .filter(Boolean)
        .join(', ');
}

const programLine = (program: ScreenProgram) =>
    program.name + (program.cue ? ' · ' + program.cue : '');

/**
 * A row of the slide rail (prototype `VK.slideRail`), in the Layers list's row style: its number,
 * a thumbnail at the wall's proportion, the code mark and the live background's program with its
 * cue. The current slide shows its title; others show it as a tooltip, and on touch below the
 * thumbnail. The row menu (⋯, or right-click) has Duplicate, Rename, Move earlier, Move later
 * and Delete from the editor's actions (decision 89); it shows on the current slide, on hover,
 * focus and touch (touch-adaptive controls).
 */
export function SlideItem({
    slide,
    n,
    isSelected,
    isActive,
    picked = false,
    layout,
    layers,
    editable = false
}: SlideItemProps) {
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

    const program = screenProgramOf(slide.program);
    const title = editing ? (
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
            onPointerDown={(e) => e.stopPropagation()}
            className="col-span-2 col-start-2 h-7 min-w-0 rounded-ctl border border-accent bg-field px-1.5 outline-none"
        />
    ) : (
        <span
            data-slide-title
            onDoubleClick={(e) => {
                if (!editable) return;
                e.stopPropagation();
                rename();
            }}
            className={cn(
                'col-span-2 col-start-2 min-w-0',
                isActive
                    ? 'line-clamp-2 font-medium text-text'
                    : 'hidden truncate text-text-2 touch-only:block'
            )}
        >
            {slide.name}
        </span>
    );

    const row = (
        <div
            aria-current={isActive || undefined}
            onContextMenu={(e) => {
                if (!hasMenu) return;
                e.preventDefault();
                setPointer({ x: e.clientX, y: e.clientY });
                setMenu(true);
            }}
            className={listRowClass(
                isActive || isSelected,
                'grid grid-cols-[1.25rem_minmax(0,1fr)_1.75rem] items-start gap-x-2 gap-y-1 py-1.5 pr-1 pl-1'
            )}
        >
            <span
                className={cn(
                    'text-right leading-5 tabular-nums',
                    isActive ? 'font-semibold text-text' : 'text-text-2'
                )}
            >
                {n}
            </span>
            <SlideThumb
                layers={layers}
                background={slide.program}
                layout={layout}
                picked={picked}
            />
            <span className="flex flex-col items-center gap-0.5">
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
                                        editing && 'invisible'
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
                {program && (
                    <span
                        aria-hidden
                        data-slide-code
                        className="font-mono text-xs leading-5 text-text-2"
                    >
                        {'</>'}
                    </span>
                )}
            </span>
            {program && (
                <span
                    aria-hidden
                    data-slide-program
                    className="col-span-2 col-start-2 flex min-w-0 items-center gap-1 text-text-2"
                >
                    <CodeIcon className="size-3.5 shrink-0" />
                    <span className="truncate font-mono text-xs">{programLine(program)}</span>
                </span>
            )}
            {title}
        </div>
    );

    // Other slides' titles are a tooltip for the pointer; touch shows them in the row.
    return (
        <Tooltip disabled={isActive || editing || !editable}>
            <TooltipTrigger render={row} />
            <TooltipContent side="right">{slide.name}</TooltipContent>
        </Tooltip>
    );
}
