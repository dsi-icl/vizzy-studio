import {
    BugBeetleIcon,
    CircleIcon,
    CodeIcon,
    CopyIcon,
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
    TextTIcon,
    TrashIcon,
    WaveSineIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { cn } from '@repo/ui/lib/utils';
import { useState } from 'react';

import { useEditorStore } from '~/lib/editorStore';
import type { LayerWithEditorState } from '~/lib/types';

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
        case 'background':
            return <WaveSineIcon {...props} />;
        default:
            return <BugBeetleIcon {...props} />;
    }
}

/** A layer's name for people: its text, file name, address or element, else its kind. */
export function layerName(layer: LayerWithEditorState): string {
    switch (layer.type) {
        case 'text':
            return layer.textHtml.replace(/<[^>]*>/g, '').slice(0, 40) || 'Text';
        case 'image':
            return layer.name?.trim() || 'Image';
        case 'video':
            return layer.name?.trim() || 'Video';
        case 'map':
            return 'Map';
        case 'web':
            return layer.url.startsWith('vizzy:')
                ? layer.url.slice(layer.url.indexOf('/') + 1)
                : layer.url || 'Web page';
        case 'shape':
            return layer.shape === 'oval'
                ? 'Oval'
                : layer.shape === 'rectangle'
                  ? 'Rectangle'
                  : 'Shape';
        case 'line':
            return 'Drawn line';
        case 'background':
            return 'Background style';
        default:
            return 'Element';
    }
}

/** A layer's kind, said in the inspector beside its name. */
export function layerKind(layer: LayerWithEditorState): string {
    switch (layer.type) {
        case 'web':
            return layer.url.startsWith('vizzy:') ? 'Live element' : 'Web page';
        case 'line':
            return 'Line';
        case 'shape':
            return 'Shape';
        default:
            return layer.type.charAt(0).toUpperCase() + layer.type.slice(1);
    }
}

interface LayerItemProps {
    layer: LayerWithEditorState;
    isSelected: boolean;
}

/**
 * A row of the Layers tab (touch-adaptive controls §4): the row selects and drags; Hide and Lock
 * show on hover, focus, touch and the selected row, and stay shown while on; the row menu (⋯, or
 * right-click) adds Copy and Delete.
 */
export function LayerItem({ layer, isSelected }: LayerItemProps) {
    const s = useEditorStore.getState;
    const isHidden = !layer.config.visible;
    const isLocked = Boolean(layer.config.locked);
    const name = layerName(layer);
    const [menu, setMenu] = useState(false);

    return (
        <div
            aria-current={isSelected || undefined}
            onContextMenu={(e) => {
                e.preventDefault();
                setMenu(true);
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
            <DropdownMenu open={menu} onOpenChange={setMenu}>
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
                <DropdownMenuContent align="end">
                    <DropdownMenuItem
                        disabled={layer.isUploading}
                        onClick={() => s().copyLayer(layer.numericId)}
                    >
                        <CopyIcon /> Copy
                        <DropdownMenuShortcut>⌘C</DropdownMenuShortcut>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => s().toggleLayerVisibility(layer.numericId)}>
                        {isHidden ? <EyeIcon /> : <EyeSlashIcon />} {isHidden ? 'Show' : 'Hide'}
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => s().toggleLayerLock(layer.numericId)}>
                        {isLocked ? <LockOpenIcon /> : <LockIcon />} {isLocked ? 'Unlock' : 'Lock'}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                        variant="destructive"
                        onClick={() => s().removeLayer(layer.numericId)}
                    >
                        <TrashIcon /> Delete
                        <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>
        </div>
    );
}
