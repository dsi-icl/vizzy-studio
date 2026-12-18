'use client';

import { preferences } from '@repo/ui/lib/browser-storage';
import { cn } from '@repo/ui/lib/utils';
import * as React from 'react';
import * as ResizablePrimitive from 'react-resizable-panels';

/**
 * Resizable panes (prototype `VK.split`), over react-resizable-panels.
 *
 * Sizes are remembered per person (decision 55): give the group a `remember` name (kebab-case,
 * one per layout, e.g. `studio-source`) and give every panel an `id`. The layout is stored in this
 * browser under the signed-in person set by `PaneOwnerProvider`, so two people sharing a browser
 * keep their own sizes. Only sizes the person chose are saved, never those from a window resize.
 * When panels are rendered conditionally, list the ids present in `panelIds` so each combination
 * keeps its own layout.
 *
 *   <ResizablePanelGroup orientation="horizontal" remember="studio-source" panelIds={ids}>
 *       <ResizablePanel id="files" defaultSize={256} minSize={188} />
 *       <ResizableHandle />
 *       <ResizablePanel id="code" minSize={280} />
 *   </ResizablePanelGroup>
 */
const PaneOwner = React.createContext('anyone');

/** Sets whose pane sizes are read and saved below it: the signed-in person's id. */
function PaneOwnerProvider({
    owner,
    children
}: {
    owner: string | null | undefined;
    children: React.ReactNode;
}) {
    return <PaneOwner value={owner || 'anyone'}>{children}</PaneOwner>;
}

// The library's default storage reads localStorage during server rendering; this one is safe there
// and when the browser refuses persistent storage (the layout then lasts for the session).
const paneStorage: ResizablePrimitive.LayoutStorage = {
    getItem: (key) => (typeof window === 'undefined' ? null : preferences.getItem(key)),
    setItem: (key, value) => preferences.setItem(key, value)
};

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
    const owner = React.use(PaneOwner);
    const layout = ResizablePrimitive.useDefaultLayout({
        id: `panes:${owner}:${remember}`,
        storage: paneStorage,
        panelIds,
        onlySaveAfterUserInteractions: true
    });
    return (
        <ResizablePrimitive.Group
            data-slot="resizable-panel-group"
            className={cn(groupClass, className)}
            defaultLayout={layout.defaultLayout}
            onLayoutChanged={(next, meta) => {
                layout.onLayoutChanged(next, meta);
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

export { PaneOwnerProvider, ResizableHandle, ResizablePanel, ResizablePanelGroup };
