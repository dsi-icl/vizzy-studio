import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { navigateSlide, type Placement } from '~/lib/slideNavigation';
import type { Session } from '~/lib/studioLink';
import { workspace } from '~/lib/workspaceClient';

import { WorkspaceFrame } from './WorkspaceFrame';

export function StudioPreview({
    project,
    entry,
    preview,
    session,
    continuous
}: {
    continuous?: string;
    project: string;
    entry: string;
    preview: string;
    session?: Session;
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
    const frame = (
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
    if (!wall && !controller) return frame;
    return (
        <section aria-label="Draft preview" className="flex h-full min-h-36 flex-col bg-muted/30">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-background px-3 py-2 text-xs">
                <strong>
                    {controller
                        ? 'Controller'
                        : entry.startsWith('slide/')
                          ? 'Slide background'
                          : 'Full screen'}
                </strong>
                {controller ? (
                    <span className="text-muted-foreground">
                        {continuous
                            ? 'Test commands · Isolated'
                            : 'Preview only · Commands disabled'}
                    </span>
                ) : (
                    <select
                        aria-label="Preview screen"
                        className="rounded border bg-background px-1 py-0.5"
                        value={index}
                        onChange={(e) => setTile(Number(e.target.value))}
                    >
                        {Array.from({ length: columns * rows }, (_, i) => (
                            <option key={i} value={i}>
                                Column {(i % columns) + 1} · Row {Math.floor(i / columns) + 1}
                            </option>
                        ))}
                    </select>
                )}
            </div>
            <div
                ref={box}
                className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
            >
                {controller ? (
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
                <div className="border-t px-3 py-2 text-xs text-muted-foreground">
                    {screenWidth} × {screenHeight} px · {columns} × {rows} screens
                </div>
            )}
        </section>
    );
}
