import { CheckIcon, PaintBucketIcon, PlusIcon } from '@phosphor-icons/react';
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger
} from '@repo/ui/components/dropdown-menu';
import { cn } from '@repo/ui/lib/utils';
import { createElement, Fragment, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import {
    iconOf,
    labelOf,
    runAction,
    slideMenuFor,
    type ActionId,
    type MenuEntry
} from '~/lib/editorActions';
import type { Point } from '~/lib/editorPaste';
import { useEditorStore } from '~/lib/editorStore';
import type { LayerWithEditorState } from '~/lib/types';

import { ActionMenuItem } from './ActionMenuItem';
import { DASHES, DashPreview, QUICK_WIDTHS } from './AppearanceFields';

/** Where the menu opened: on screen for the popup, and on the wall for what it places. */
export type SlideMenuPlace = { client: Point; wall: Point };

/** What *Add here* offers: the tool row's tools that place something at a point. */
const ADD_HERE: ActionId[] = ['add-text', 'add-rectangle', 'add-oval', 'add-web', 'add-map'];

/**
 * The slide menu (decision 89): right-click, long-press, the context-menu key or Shift+F10 on the
 * stage. What the selected kind can do comes first; then cut, copy, paste, duplicate and delete;
 * arrange; lock, hide and rename. On empty stage it pastes and adds at the pointer. Every item
 * runs the editor's one action registry; full controls stay in the inspector.
 */
export function SlideMenu({
    place,
    onClose
}: {
    place: SlideMenuPlace | null;
    onClose: () => void;
}) {
    const state = useEditorStore();
    const sections = useMemo(() => (place ? slideMenuFor(state) : []), [place, state]);
    const anchor = useMemo(
        () =>
            place && {
                getBoundingClientRect: () =>
                    DOMRect.fromRect({ x: place.client.x, y: place.client.y, width: 0, height: 0 })
            },
        [place]
    );
    if (!place) return null;
    const target = { at: place.wall };

    const entry = (e: MenuEntry, key: string) => {
        switch (e.kind) {
            case 'action':
                return <ActionMenuItem key={key} id={e.id} target={target} />;
            case 'submenu':
                return (
                    <DropdownMenuSub key={key}>
                        <DropdownMenuSubTrigger>
                            {createElement(e.icon)} {e.label}
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                            {e.items.map((id) => (
                                <ActionMenuItem key={id} id={id} target={target} />
                            ))}
                        </DropdownMenuSubContent>
                    </DropdownMenuSub>
                );
            case 'style':
                return <StyleMenu key={key} style={e.style} />;
            case 'add-here':
                return (
                    <DropdownMenuSub key={key}>
                        <DropdownMenuSubTrigger>
                            <PlusIcon /> Add here
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                            {ADD_HERE.map((id) => (
                                <ActionMenuItem key={id} id={id} target={target} />
                            ))}
                        </DropdownMenuSubContent>
                    </DropdownMenuSub>
                );
            case 'toggle': {
                return (
                    <DropdownMenuCheckboxItem
                        key={key}
                        checked={e.id === 'snap' ? state.isSnapping : state.showGrid}
                        onCheckedChange={() => runAction(e.id)}
                    >
                        {createElement(iconOf(e.id, state))} {labelOf(e.id, state)}
                    </DropdownMenuCheckboxItem>
                );
            }
        }
    };

    return (
        <DropdownMenu
            open
            onOpenChange={(open) => {
                if (!open) onClose();
            }}
        >
            <DropdownMenuContent
                anchor={anchor}
                // Beside the pointer, as a system context menu opens, moving up to fit.
                side="right"
                align="start"
                sideOffset={2}
                collisionAvoidance={COLLISIONS}
                aria-label="Slide menu"
                className="w-auto min-w-56"
            >
                {sections.map((section, i) => (
                    <Fragment key={i}>
                        {i > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuGroup>
                            {section.map((e, j) => entry(e, i + ':' + j))}
                        </DropdownMenuGroup>
                    </Fragment>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

const COLLISIONS = { side: 'flip', align: 'shift' } as const;

const STYLE_LABELS = { fill: 'Fill', stroke: 'Stroke', thickness: 'Thickness', dash: 'Dash' };

/** Quick swatches, widths or dashes for the selected shapes and lines; the inspector has the rest. */
function StyleMenu({ style }: { style: 'fill' | 'stroke' | 'thickness' | 'dash' }) {
    const { layer, recent } = useEditorStore(
        useShallow((s) => ({
            layer: s.layers.get(Number(s.selectedLayerIds[0])) as
                | Extract<LayerWithEditorState, { type: 'shape' | 'line' }>
                | undefined,
            recent: s.recentColours
        }))
    );
    const s = useEditorStore.getState;
    if (!layer) return null;
    const current =
        style === 'fill' && layer.type === 'shape'
            ? layer.fill
            : style === 'stroke'
              ? layer.strokeColor
              : null;
    // None has its own swatch at the end of the fills.
    const colours = [...new Set([...(current ? [current] : []), ...recent])]
        .filter((colour) => colour !== 'transparent')
        .slice(0, 8);

    return (
        <DropdownMenuSub>
            <DropdownMenuSubTrigger>
                {style === 'fill' || style === 'stroke' ? (
                    <span
                        aria-hidden
                        className={cn(
                            'size-4 shrink-0 rounded-full border border-line-3',
                            style === 'stroke' && 'border-2 bg-transparent!'
                        )}
                        style={
                            style === 'fill'
                                ? { background: current ?? undefined }
                                : { borderColor: current ?? undefined }
                        }
                    />
                ) : style === 'dash' ? (
                    <DashPreview dash={layer.strokeDash} />
                ) : (
                    <PaintBucketIcon />
                )}
                {STYLE_LABELS[style]}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent aria-label={STYLE_LABELS[style]}>
                {(style === 'fill' || style === 'stroke') && (
                    <DropdownMenuGroup>
                        <DropdownMenuLabel>
                            {style === 'fill' ? 'Fill' : 'Stroke'}
                        </DropdownMenuLabel>
                        <div className="grid grid-cols-4 gap-1 px-1 pb-1">
                            {[...colours, ...(style === 'fill' ? ['transparent'] : [])].map(
                                (colour) => (
                                    <DropdownMenuItem
                                        key={colour}
                                        aria-label={
                                            (style === 'fill' ? 'Fill ' : 'Stroke ') +
                                            (colour === 'transparent' ? 'none' : colour)
                                        }
                                        className="min-h-0 justify-center p-1"
                                        onClick={() =>
                                            style === 'fill'
                                                ? s().setShapeFill(colour)
                                                : s().setStrokeColor(colour)
                                        }
                                    >
                                        <span
                                            aria-hidden
                                            className={cn(
                                                'size-6 rounded-ctl border border-line-3',
                                                colour === current && 'ring-2 ring-accent'
                                            )}
                                            style={{
                                                background:
                                                    colour === 'transparent'
                                                        ? 'repeating-conic-gradient(var(--color-line-2) 0 25%, transparent 0 50%) 50% / 8px 8px'
                                                        : colour
                                            }}
                                        />
                                    </DropdownMenuItem>
                                )
                            )}
                        </div>
                    </DropdownMenuGroup>
                )}
                {style === 'thickness' &&
                    QUICK_WIDTHS.map((width) => (
                        <DropdownMenuItem key={width} onClick={() => s().setStrokeWidth(width)}>
                            <span aria-hidden className="flex w-6 items-center">
                                <span
                                    className="w-full rounded-full bg-text-2"
                                    style={{ height: Math.max(1, width / 8) }}
                                />
                            </span>
                            {width} px
                            {layer.strokeWidth === width && (
                                <CheckIcon className="ml-auto text-accent!" />
                            )}
                        </DropdownMenuItem>
                    ))}
                {style === 'dash' &&
                    DASHES.map(({ label, dash }) => (
                        <DropdownMenuItem key={label} onClick={() => s().setStrokeDash(dash)}>
                            <DashPreview dash={dash} /> {label}
                            {JSON.stringify(layer.strokeDash) === JSON.stringify(dash) && (
                                <CheckIcon className="ml-auto text-accent!" />
                            )}
                        </DropdownMenuItem>
                    ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => runAction('more-style')}>
                    {createElement(iconOf('more-style'))} {labelOf('more-style')}
                </DropdownMenuItem>
            </DropdownMenuSubContent>
        </DropdownMenuSub>
    );
}
