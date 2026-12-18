import {
    BugBeetleIcon,
    CircleIcon,
    CodeIcon,
    DotsSixVerticalIcon,
    DotsThreeIcon,
    EyeIcon,
    EyeSlashIcon,
    FilmSlateIcon,
    GlobeIcon,
    ImageIcon,
    LockIcon,
    LockOpenIcon,
    MapTrifoldIcon,
    RectangleIcon,
    ScribbleIcon,
    ShapesIcon,
    TextTIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { cn } from '@repo/ui/lib/utils';
import { useState } from 'react';

import type { ActionId } from '~/lib/editorActions';
import { useEditorStore } from '~/lib/editorStore';
import { layerName } from '~/lib/layerNames';
import type { LayerWithEditorState } from '~/lib/types';

import { ActionMenuItem, rowMenuEvents } from './editor/ActionMenuItem';

/** The icon of a layer's kind. */
export function LayerIcon({ layer }: { layer: LayerWithEditorState }) {
    const props = { className: 'size-4 shrink-0', 'aria-hidden': true } as const;
    switch (layer.type) {
        case 'text':
            return <TextTIcon {...props} />;
        case 'image':
            return <ImageIcon {...props} />;
        case 'video':
            return <FilmSlateIcon {...props} />;
        case 'map':
            return <MapTrifoldIcon {...props} />;
        case 'web':
            return layer.url.startsWith('vizzy:') ? (
                <CodeIcon {...props} />
            ) : (
                <GlobeIcon {...props} />
            );
        case 'shape':
            return layer.shape === 'oval' ? (
                <CircleIcon {...props} />
            ) : layer.shape === 'rectangle' ? (
                <RectangleIcon {...props} />
            ) : (
                <ShapesIcon {...props} />
            );
        case 'line':
            return <ScribbleIcon {...props} />;
        default:
            return <BugBeetleIcon {...props} />;
    }
}

/** The row menu: registry actions on the row's layer (decision 89); null is a separator. */
const ROW_MENU: (ActionId | null)[] = [
    'copy',
    'duplicate',
    'hide',
    'lock',
    'rename',
    null,
    'delete'
];

interface LayerItemProps {
    layer: LayerWithEditorState;
    isSelected: boolean;
}

/**
 * A row of the Layers tab (touch-adaptive controls §4): the row selects and drags; Hide and Lock
 * show on hover, focus, touch and the selected row, and stay shown while on; the row menu (⋯, or
 * right-click) adds Copy, Duplicate, Rename and Delete from the editor's actions.
 */
export function LayerItem({ layer, isSelected }: LayerItemProps) {
    const s = useEditorStore.getState;
    const isHidden = !layer.config.visible;
    const isLocked = Boolean(layer.config.locked);
    const name = layerName(layer);
    const [menu, setMenu] = useState(false);
    // The row menu acts on the selection, so opening it selects this row's layer first.
    const openMenu = (open: boolean) => {
        if (open && !isSelected) s().toggleLayerSelection(String(layer.numericId), false, false);
        setMenu(open);
    };

    return (
        <div
            aria-current={isSelected || undefined}
            onContextMenu={(e) => {
                e.preventDefault();
                openMenu(true);
            }}
            className={cn(
                'reveal-host flex min-h-control items-center gap-1.5 rounded-ctl border pr-1 pl-1 touch-only:min-h-touch',
                isSelected
                    ? 'border-accent bg-accent-bg text-text'
                    : 'border-transparent hover:bg-hover',
                isHidden && 'text-text-3'
            )}
        >
            <DotsSixVerticalIcon aria-hidden className="reveal size-4 shrink-0 text-text-3" />
            <LayerIcon layer={layer} />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <Button
                variant="ghost"
                size="icon-sm"
                className="reveal touch-only:size-touch"
                data-on={isHidden || isSelected || undefined}
                aria-pressed={isHidden}
                aria-label={`Hide ${name}`}
                title={isHidden ? 'Show' : 'Hide'}
                onClick={(e) => {
                    e.stopPropagation();
                    s().toggleLayerVisibility(layer.numericId);
                }}
            >
                {isHidden ? <EyeSlashIcon /> : <EyeIcon />}
            </Button>
            <Button
                variant="ghost"
                size="icon-sm"
                className="reveal touch-only:size-touch"
                data-on={isLocked || isSelected || undefined}
                aria-pressed={isLocked}
                aria-label={`Lock ${name}`}
                title={isLocked ? 'Unlock' : 'Lock'}
                onClick={(e) => {
                    e.stopPropagation();
                    s().toggleLayerLock(layer.numericId);
                }}
            >
                {isLocked ? <LockIcon /> : <LockOpenIcon />}
            </Button>
            <DropdownMenu open={menu} onOpenChange={openMenu}>
                <DropdownMenuTrigger
                    render={
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            className="reveal touch-only:size-touch"
                            data-on={isSelected || undefined}
                            aria-label={`Actions for ${name}`}
                            onClick={(e) => e.stopPropagation()}
                        />
                    }
                >
                    <DotsThreeIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" {...rowMenuEvents}>
                    {ROW_MENU.map((id) =>
                        id === null ? (
                            <DropdownMenuSeparator key="separator" />
                        ) : (
                            <ActionMenuItem key={id} id={id} />
                        )
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    );
}
