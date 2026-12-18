import {
    ArrowClockwiseIcon,
    ArrowCounterClockwiseIcon,
    ArrowsClockwiseIcon,
    CaretDownIcon,
    CircleIcon,
    CodeIcon,
    CursorIcon,
    DotsThreeIcon,
    EraserIcon,
    GlobeSimpleIcon,
    GridNineIcon,
    ImageIcon,
    KeyboardIcon,
    MagnetIcon,
    MapTrifoldIcon,
    PencilSimpleIcon,
    RectangleIcon,
    SidebarIcon,
    SidebarSimpleIcon,
    TextTIcon,
    TrashIcon,
    VideoCameraIcon
} from '@phosphor-icons/react';
import { useAuth } from '@repo/auth/tanstack/hooks';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { TipButton } from '@repo/ui/components/tip-button';
import { TooltipProvider } from '@repo/ui/components/tooltip';
import { cn } from '@repo/ui/lib/utils';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useShallow } from 'zustand/react/shallow';

import { EditorEngine } from '~/lib/editorEngine';
import { useEditorStore } from '~/lib/editorStore';
import { workspace, type Tree } from '~/lib/workspaceClient';

import { useFilesPanel } from '../StudioWorkspace';
import { useSourceLink } from './editorLink';
import { EditorShortcuts } from './EditorShortcuts';
import { useInspectorPanel } from './inspectorPanel';
import { isTypingTarget } from './keys';

/**
 * The editor's tool row (decision 69, prototype `VK.editorTools`): undo and redo, the tools
 * (select, text, shapes, draw, eraser), what can be placed (media, web page, video, live element),
 * snap and grid, the panel toggles and *More*. Every tool has a key; the row scrolls sideways
 * rather than cutting tools off when the canvas is narrow.
 */
export function EditorToolRow({ onChooseVideo }: { onChooseVideo: () => void }) {
    const { user } = useAuth();
    const engine = typeof window === 'undefined' ? null : EditorEngine.getInstance();
    const { projectId, isDrawing, isErasing, isSnapping, showGrid, canErase, branch } =
        useEditorStore(
            useShallow((s) => {
                const id = s.selectedLayerIds.length === 1 ? s.selectedLayerIds[0] : null;
                const layer = id ? s.layers.get(parseInt(id)) : undefined;
                return {
                    projectId: s.projectId,
                    branch: s.workspaceBranch,
                    isDrawing: s.isDrawing,
                    isErasing: s.isErasing,
                    isSnapping: s.isSnapping,
                    showGrid: s.showGrid,
                    canErase: layer?.type === 'line' && !layer.config.locked
                };
            })
        );
    const store = useEditorStore.getState;
    const left = useFilesPanel();
    const inspector = useInspectorPanel();
    const [shortcuts, setShortcuts] = useState(false);
    const [clearing, setClearing] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    useEffect(() => {
        if (isErasing && !canErase) store().setErasing(false);
    }, [canErase, isErasing, store]);

    const openMedia = () => {
        inspector.show();
        store().setInspectorTab('media');
    };

    // Single-letter tool keys (prototype `VK.editorKeys`); ? opens the list of keys.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
            if (isTypingTarget(e.target) || useEditorStore.getState().editingTextLayerId !== null)
                return;
            if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]'))
                return;
            const s = useEditorStore.getState();
            const key = e.key.toLowerCase();
            const run: Record<string, () => void> = {
                v: s.selectTool,
                t: s.addTextLayer,
                r: () => s.addShapeLayer('rectangle'),
                o: () => s.addShapeLayer('oval'),
                p: s.toggleDrawing,
                e: () => {
                    if (canErase) s.setErasing(!s.isErasing);
                },
                m: openMedia,
                w: () => s.addWebLayer(),
                g: s.toggleGrid,
                '?': () => setShortcuts(true)
            };
            const action = run[e.key === '?' ? '?' : key];
            if (!action || (e.shiftKey && e.key !== '?')) return;
            e.preventDefault();
            action();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    const tool = (pressed: boolean) => (pressed ? 'secondary' : 'ghost');

    const tools = useRef<HTMLDivElement>(null);
    const [more, setMore] = useState({ start: false, end: false });
    const measure = useCallback(() => {
        const el = tools.current;
        if (!el) return;
        const start = el.scrollLeft > 1;
        const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
        setMore((old) => (old.start === start && old.end === end ? old : { start, end }));
    }, []);
    useEffect(() => {
        const el = tools.current;
        if (!el) return;
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, [measure]);

    return (
        <TooltipProvider>
            <div
                role="toolbar"
                aria-label="Tools"
                className="flex h-12 min-w-0 shrink-0 items-center border-b border-line bg-panel"
            >
                {/* The tools scroll on their own when the pane is narrow, fading at the hidden
                    edge, so the view toggles beside them never cover a tool. */}
                <div
                    ref={tools}
                    onScroll={measure}
                    // A mouse wheel scrolls the tools sideways too.
                    onWheel={(e) => {
                        if (e.deltaX || !e.deltaY) return;
                        e.currentTarget.scrollLeft += e.deltaY;
                    }}
                    style={{
                        maskImage:
                            more.start || more.end
                                ? `linear-gradient(to right, ${more.start ? 'transparent, black 2rem' : 'black'}, ${more.end ? 'black calc(100% - 2rem), transparent' : 'black'})`
                                : undefined
                    }}
                    className="flex h-full min-w-0 flex-1 scrollbar-none items-center gap-1 overflow-x-auto px-2"
                >
                    <TipButton
                        size="icon"
                        tip="Undo · ⌘Z"
                        aria-label="Undo"
                        aria-keyshortcuts="Meta+Z"
                        onClick={() => engine?.transformHistory('undo')}
                    >
                        <ArrowCounterClockwiseIcon />
                    </TipButton>
                    <TipButton
                        size="icon"
                        tip="Redo · ⇧⌘Z"
                        aria-label="Redo"
                        aria-keyshortcuts="Meta+Shift+Z"
                        onClick={() => engine?.transformHistory('redo')}
                    >
                        <ArrowClockwiseIcon />
                    </TipButton>
                    <Divider />
                    <TipButton
                        size="icon"
                        variant={tool(!isDrawing && !isErasing)}
                        aria-pressed={!isDrawing && !isErasing}
                        tip="Select · V"
                        aria-label="Select"
                        aria-keyshortcuts="V"
                        onClick={() => store().selectTool()}
                    >
                        <CursorIcon />
                    </TipButton>
                    <TipButton
                        size="icon"
                        tip="Text · T"
                        aria-label="Text"
                        aria-keyshortcuts="T"
                        onClick={() => store().addTextLayer()}
                    >
                        <TextTIcon />
                    </TipButton>
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={
                                <TipButton
                                    size="icon"
                                    tip="Shapes · R"
                                    aria-label="Shapes"
                                    className="relative"
                                />
                            }
                        >
                            <RectangleIcon />
                            <CaretDownIcon className="absolute right-0.5 bottom-0.5 size-2.5!" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                            <DropdownMenuItem onClick={() => store().addShapeLayer('rectangle')}>
                                <RectangleIcon /> Rectangle
                                <DropdownMenuShortcut>R</DropdownMenuShortcut>
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => store().addShapeLayer('oval')}>
                                <CircleIcon /> Oval
                                <DropdownMenuShortcut>O</DropdownMenuShortcut>
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <TipButton
                        size="icon"
                        variant={tool(isDrawing)}
                        aria-pressed={isDrawing}
                        tip="Draw · P"
                        aria-label="Draw"
                        aria-keyshortcuts="P"
                        onClick={() => store().toggleDrawing()}
                    >
                        <PencilSimpleIcon />
                    </TipButton>
                    <TipButton
                        size="icon"
                        variant={tool(isErasing)}
                        aria-pressed={isErasing}
                        tip={canErase ? 'Eraser · E' : 'Eraser · select a drawn line first'}
                        aria-label="Eraser"
                        aria-keyshortcuts="E"
                        disabled={!canErase}
                        onClick={() => store().setErasing(!isErasing)}
                    >
                        <EraserIcon />
                    </TipButton>
                    <Divider />
                    <TipButton
                        size="icon"
                        tip="Media · M"
                        aria-label="Media"
                        aria-keyshortcuts="M"
                        onClick={openMedia}
                    >
                        <ImageIcon />
                    </TipButton>
                    <TipButton
                        size="icon"
                        tip="Web page · W"
                        aria-label="Web page"
                        aria-keyshortcuts="W"
                        onClick={() => store().addWebLayer()}
                    >
                        <GlobeSimpleIcon />
                    </TipButton>
                    <TipButton size="icon" tip="Video" aria-label="Video" onClick={onChooseVideo}>
                        <VideoCameraIcon />
                    </TipButton>
                    {projectId && (
                        <LiveElementMenu
                            projectId={projectId}
                            branch={branch}
                            canMap={!!user}
                            onMap={() => store().addMapLayer()}
                        />
                    )}
                </div>
                <div className="flex shrink-0 items-center gap-1 pr-2 pl-1">
                    <TipButton
                        size="icon"
                        variant={tool(isSnapping)}
                        aria-pressed={isSnapping}
                        tip="Snap to edges and screens"
                        aria-label="Snap"
                        onClick={() => store().toggleSnapping()}
                    >
                        <MagnetIcon />
                    </TipButton>
                    <TipButton
                        size="icon"
                        variant={tool(showGrid)}
                        aria-pressed={showGrid}
                        tip="Grid · G"
                        aria-label="Grid"
                        aria-keyshortcuts="G"
                        onClick={() => store().toggleGrid()}
                    >
                        <GridNineIcon />
                    </TipButton>
                    <Divider />
                    {left && (
                        <TipButton
                            size="icon"
                            variant={tool(!left.hidden)}
                            aria-pressed={!left.hidden}
                            tip={left.hidden ? 'Show slides' : 'Hide slides'}
                            aria-label="Slides panel"
                            onClick={left.toggle}
                        >
                            <SidebarSimpleIcon />
                        </TipButton>
                    )}
                    <TipButton
                        size="icon"
                        variant={tool(!inspector.hidden)}
                        aria-pressed={!inspector.hidden}
                        tip={inspector.hidden ? 'Show inspector' : 'Hide inspector'}
                        aria-label="Inspector"
                        onClick={inspector.toggle}
                    >
                        <SidebarIcon className="-scale-x-100" />
                    </TipButton>
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={<TipButton size="icon" tip="More" aria-label="More" />}
                        >
                            <DotsThreeIcon />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-56">
                            <DropdownMenuItem onClick={() => setRefreshing(true)}>
                                <ArrowsClockwiseIcon /> Refresh all screens…
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                variant="destructive"
                                onClick={() => setClearing(true)}
                            >
                                <TrashIcon /> Clear slide…
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => setShortcuts(true)}>
                                <KeyboardIcon /> Keyboard shortcuts
                                <DropdownMenuShortcut>?</DropdownMenuShortcut>
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>
            <ConfirmDialog
                open={clearing}
                onOpenChange={setClearing}
                danger
                title="Clear this slide?"
                description="Every element on the slide is removed. Undo brings them back."
                confirmLabel="Clear slide"
                onConfirm={() => {
                    store().clearStage();
                    setClearing(false);
                }}
            />
            <ConfirmDialog
                open={refreshing}
                onOpenChange={setRefreshing}
                title="Refresh all screens?"
                description="Every screen showing this presentation reloads. People in the room see a short blank."
                confirmLabel="Refresh all screens"
                onConfirm={() => {
                    store().reboot();
                    setRefreshing(false);
                }}
            />
            <EditorShortcuts open={shortcuts} onOpenChange={setShortcuts} />
        </TooltipProvider>
    );
}

function Divider() {
    return <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-line" />;
}

const NEW_ELEMENT = { create: 'element' } as const;

/** *Live element* (L): the project's programmable elements, and the built-in map (decision 69). */
function LiveElementMenu({
    projectId,
    branch,
    canMap,
    onMap
}: {
    projectId: string;
    branch?: string;
    canMap: boolean;
    onMap: () => void;
}) {
    const [items, setItems] = useState<Tree['entries'] | null>(null);
    const [open, setOpen] = useState(false);
    const add = useEditorStore((s) => s.addWebLayer);
    const split = useSourceLink(projectId, NEW_ELEMENT);
    const source = branch ? projectId + ':' + branch : projectId;

    useEffect(() => {
        if (!open) return;
        let live = true;
        void workspace<Tree>(source, 'tree')
            .then((tree) => {
                if (live) setItems(tree.entries.filter((e) => e.kind === 'element'));
            })
            .catch(() => {
                if (live) setItems([]);
                toast.error('Cannot load the project’s code');
            });
        return () => {
            live = false;
        };
    }, [open, source]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'l')
                return;
            if (isTypingTarget(e.target) || useEditorStore.getState().editingTextLayerId !== null)
                return;
            if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]'))
                return;
            e.preventDefault();
            setOpen(true);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    return (
        <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger
                render={
                    <TipButton
                        size="icon"
                        tip="Live element · L"
                        aria-label="Live element"
                        aria-keyshortcuts="L"
                    />
                }
            >
                <CodeIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-64">
                <DropdownMenuGroup>
                    <DropdownMenuLabel>Elements in this project</DropdownMenuLabel>
                    {items === null ? (
                        <DropdownMenuItem disabled>Loading…</DropdownMenuItem>
                    ) : items.length === 0 ? (
                        <DropdownMenuItem disabled>No elements yet</DropdownMenuItem>
                    ) : (
                        items.map((e) => (
                            <DropdownMenuItem
                                key={e.path}
                                onClick={() => add('vizzy:' + e.kind + '/' + e.name)}
                            >
                                <CodeIcon />
                                <span className="min-w-0 flex-1 truncate">{e.name}</span>
                            </DropdownMenuItem>
                        ))
                    )}
                </DropdownMenuGroup>
                {canMap && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuGroup>
                            <DropdownMenuLabel>Built in</DropdownMenuLabel>
                            <DropdownMenuItem onClick={onMap}>
                                <MapTrifoldIcon /> Map
                            </DropdownMenuItem>
                        </DropdownMenuGroup>
                    </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link {...split} />} className={cn('text-text-2')}>
                    <CodeIcon /> Write a new element in Split…
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
