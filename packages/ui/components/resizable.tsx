'use client';

import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';
import * as ResizablePrimitive from 'react-resizable-panels';

/**
 * Resizable panes (prototype `VK.split`), over react-resizable-panels.
 *
 * Sizes are remembered per person (decisions 55 and 105): give the group a `remember` name
 * (kebab-case, one per layout, e.g. `studio-source`) and give every panel an `id`. The layout is
 * kept by the `PaneMemoryProvider` above it, which the app backs with the signed-in person's
 * account, per window size class. Only sizes the person chose are saved, never those from a window
 * resize. When panels are rendered conditionally, list the ids present in `panelIds` so each
 * combination keeps its own layout.
 *
 *   <ResizablePanelGroup orientation="horizontal" remember="studio-source" panelIds={ids}>
 *       <ResizablePanel id="files" defaultSize={256} minSize={188} />
 *       <ResizableHandle />
 *       <ResizablePanel id="code" minSize={280} />
 *   </ResizablePanelGroup>
 */
export type PaneMemory = {
    /** The remembered layout of a group, by its name. */
    layoutOf: (group: string) => ResizablePrimitive.Layout | undefined;
    /** Remembers a layout the person chose. */
    remember: (group: string, layout: ResizablePrimitive.Layout) => void;
};
const forgetful: PaneMemory = { layoutOf: () => undefined, remember: () => undefined };
const PaneMemoryContext = React.createContext<PaneMemory>(forgetful);

/** Keeps the layouts of remembered groups below it. */
function PaneMemoryProvider({
    memory,
    children
}: {
    memory: PaneMemory;
    children: React.ReactNode;
}) {
    return <PaneMemoryContext value={memory}>{children}</PaneMemoryContext>;
}

const groupClass = 'flex h-full w-full aria-[orientation=vertical]:flex-col';

type GroupProps = ResizablePrimitive.GroupProps & {
    /** Remember sizes per person under this name. */
    remember?: string;
    /** Ids of the panels rendered now, when some are conditional. */
    panelIds?: string[];
};

function ResizablePanelGroup({ className, remember, panelIds, ...props }: GroupProps) {
    if (remember)
        return (
            <RememberedGroup
                remember={remember}
                panelIds={panelIds}
                className={className}
                {...props}
            />
        );
    return (
        <ResizablePrimitive.Group
            data-slot="resizable-panel-group"
            className={cn(groupClass, className)}
            {...props}
        />
    );
}

function RememberedGroup({
    className,
    remember,
    panelIds,
    onLayoutChanged,
    ...props
}: GroupProps & { remember: string }) {
    const memory = React.use(PaneMemoryContext);
    const name = (ids: readonly string[] | undefined) =>
        ids ? remember + ':' + [...ids].sort().join(',') : remember;
    // A fresh object with the same sizes must not look like a new default to the library.
    const stored = JSON.stringify(memory.layoutOf(name(panelIds)) ?? null);
    const defaultLayout = React.useMemo(
        () => (JSON.parse(stored) as ResizablePrimitive.Layout | null) ?? undefined,
        [stored]
    );
    // The server cannot know the window, so a hydrating page renders the default sizes and the
    // memory has no layout yet; it applies the remembered one once it knows the window. The
    // library reads `defaultLayout` only when the group mounts.
    const group = React.useRef<ResizablePrimitive.GroupImperativeHandle>(null);
    React.useEffect(() => {
        const handle = group.current;
        if (!defaultLayout || !handle) return;
        // Only a layout for exactly the panels shown applies; the library refuses any other.
        const shown = Object.keys(handle.getLayout()).sort().join(',');
        if (shown === Object.keys(defaultLayout).sort().join(',')) handle.setLayout(defaultLayout);
    }, [defaultLayout]);
    return (
        <ResizablePrimitive.Group
            data-slot="resizable-panel-group"
            className={cn(groupClass, className)}
            groupRef={group}
            defaultLayout={defaultLayout}
            onLayoutChanged={(next, meta) => {
                const chosen = meta.requestedLayout ?? next;
                if (meta.isUserInteraction)
                    memory.remember(name(panelIds && Object.keys(chosen)), chosen);
                onLayoutChanged?.(next, meta);
            }}
            {...props}
        />
    );
}

function ResizablePanel({ ...props }: ResizablePrimitive.PanelProps) {
    return <ResizablePrimitive.Panel data-slot="resizable-panel" {...props} />;
}

/**
 * The divider (prototype `.split-handle`): a 1 px line with a 9 px grab area, accent while hovered,
 * dragged or focused. Arrow keys move it. `withHandle` shows a grip; touch devices always do.
 */
function ResizableHandle({
    withHandle,
    className,
    ...props
}: ResizablePrimitive.SeparatorProps & {
    withHandle?: boolean;
}) {
    return (
        <ResizablePrimitive.Separator
            data-slot="resizable-handle"
            className={cn(
                'relative z-2 flex w-px shrink-0 items-center justify-center bg-line transition-colors outline-none after:absolute after:inset-y-0 after:-left-1 after:w-2.25 hover:bg-accent focus-visible:bg-accent focus-visible:ring-1 focus-visible:ring-accent aria-[orientation=horizontal]:h-px aria-[orientation=horizontal]:w-full aria-[orientation=horizontal]:after:inset-x-0 aria-[orientation=horizontal]:after:inset-y-auto aria-[orientation=horizontal]:after:-top-1 aria-[orientation=horizontal]:after:h-2.25 aria-[orientation=horizontal]:after:w-full data-[separator=active]:bg-accent touch:after:-left-3 touch:after:w-6 touch:aria-[orientation=horizontal]:after:-top-3 touch:aria-[orientation=horizontal]:after:h-6 [&[aria-orientation=horizontal]>div]:rotate-90',
                className
            )}
            {...props}
        >
            <div
                className="z-10 hidden h-6 w-1 shrink-0 rounded-full bg-line-3 data-visible:flex touch:flex touch:h-12 touch:w-1.5"
                data-visible={withHandle || undefined}
            />
        </ResizablePrimitive.Separator>
    );
}

export { PaneMemoryProvider, ResizableHandle, ResizablePanel, ResizablePanelGroup };
