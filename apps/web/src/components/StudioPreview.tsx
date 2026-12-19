import { SidebarSimpleIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { navigateSlide, type Placement } from '~/lib/slideNavigation';
import type { Session } from '~/lib/studioLink';
import { workspace } from '~/lib/workspaceClient';

import { WorkspaceFrame } from './WorkspaceFrame';

export function StudioPreview({
    project,
    entry,
    preview,
    session,
    continuous,
    toolbar,
    waiting
}: {
    continuous?: string;
    project: string;
    entry: string;
    preview?: string;
    /** The panel's own header: build status, which presentation receives live edits, and hide. */
    toolbar?: { status: ReactNode; session?: ReactNode; hide: () => void };
    session?: Session;
    /** What the panel says while there is no build to show, such as why it failed. */
    waiting?: ReactNode;
}) {
    const [simulated, simulate] = useState('');
    const { data: choices = [] } = useQuery({
        queryKey: ['studio-sessions', project],
        queryFn: () => workspace<Session[]>(project, 'sessions'),
        enabled: entry.startsWith('controller/')
    });
    const slides = choices.filter((s) => s.commit === session?.commit);
    const selected = slides.find((s) => s.slide === simulated) ?? session;
    const [tile, setTile] = useState(0);
    const [placement, place] = useState<Placement>();
    const box = useRef<HTMLDivElement>(null);
    const [scale, resize] = useState(0);
    const controller = entry.startsWith('controller/');
    const layout = session?.layout ?? {
        columns: 1,
        rows: 1,
        screenWidth: 1920,
        screenHeight: 1080
    };
    const { columns, rows, screenWidth, screenHeight } = layout;
    const index = tile < columns * rows ? tile : 0;
    const col = index % columns,
        row = Math.floor(index / columns);
    const { commit, slide, program } = selected ?? {};
    useEffect(() => {
        if (!commit || !slide) {
            place(undefined);
            return;
        }
        const effectiveAt = Date.now();
        place((last) =>
            navigateSlide(last, {
                commitId: commit,
                slideId: slide,
                program,
                navigation: {
                    launchId: commit,
                    sequence: (last?.event.sequence ?? 0) + 1,
                    effectiveAt
                }
            })
        );
    }, [commit, slide, program]);
    const wall = !controller && !entry.startsWith('element/');
    useEffect(() => {
        const node = box.current;
        if (!node || !wall) return;
        const observer = new ResizeObserver(([{ contentRect: r }]) =>
            resize(Math.min(r.width / screenWidth, r.height / screenHeight))
        );
        observer.observe(node);
        return () => observer.disconnect();
    }, [screenWidth, screenHeight, wall]);
    const frame = preview && (
        <WorkspaceFrame
            key={wall ? [commit, index, columns, rows, screenWidth, screenHeight].join('/') : entry}
            project={project}
            entry={entry}
            preview={preview}
            continuous={continuous}
            controller={controller}
            actions={
                controller
                    ? {
                          active: slide ?? '',
                          sequence: placement?.event.sequence ?? 0,
                          slides: slides.map((s) => ({ id: s.slide, name: s.name })),
                          goTo: slides.length ? simulate : undefined
                      }
                    : undefined
            }
            slide={placement?.event}
            context={
                wall
                    ? { layout, row, col, parameters: placement?.event.current.parameters }
                    : undefined
            }
        />
    );
    if (!toolbar && !wall && !controller) return frame;
    return (
        <section aria-label="Draft preview" className="flex h-full min-h-0 flex-col bg-raised/30">
            <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-1.5 text-xs">
                {toolbar ? (
                    toolbar.status
                ) : (
                    <strong>
                        {controller
                            ? 'Controller'
                            : entry.startsWith('slide/')
                              ? 'Slide background'
                              : 'Full screen'}
                    </strong>
                )}
                <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
                    {toolbar?.session}
                    {controller ? (
                        <span className="truncate text-text-2">
                            {continuous
                                ? 'Test commands · Isolated'
                                : 'Preview only · Commands disabled'}
                        </span>
                    ) : (
                        wall && (
                            <select
                                aria-label="Preview screen"
                                className="max-w-full min-w-0 truncate rounded-ctl border border-line bg-field px-1 py-0.5"
                                value={index}
                                onChange={(e) => setTile(Number(e.target.value))}
                            >
                                {Array.from({ length: columns * rows }, (_, i) => (
                                    <option key={i} value={i}>
                                        Column {(i % columns) + 1} · Row{' '}
                                        {Math.floor(i / columns) + 1}
                                    </option>
                                ))}
                            </select>
                        )
                    )}
                </div>
                {toolbar && (
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        className="shrink-0"
                        aria-label="Hide preview"
                        title="Hide preview"
                        onClick={toolbar.hide}
                    >
                        <SidebarSimpleIcon className="rotate-180" />
                    </Button>
                )}
            </div>
            <div
                ref={box}
                className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
            >
                {!preview ? (
                    <p className="max-w-sm px-4 text-center text-sm text-text-2">
                        {waiting ?? 'Building the preview…'}
                    </p>
                ) : !wall ? (
                    frame
                ) : (
                    <div
                        style={{
                            position: 'absolute',
                            width: screenWidth,
                            height: screenHeight,
                            transform: 'scale(' + scale + ')'
                        }}
                    >
                        {frame}
                    </div>
                )}
            </div>
            {wall && (
                <div className="border-t px-3 py-2 text-xs text-text-2">
                    {screenWidth} × {screenHeight} px · {columns} × {rows} screens
                </div>
            )}
        </section>
    );
}
