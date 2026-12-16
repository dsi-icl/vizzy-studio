import type { StageLayout } from '@repo/db/schema';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, useRef } from 'react';

import { navigateEditorSlide } from '~/lib/slideNavigation';
import type { SlideProgram } from '~/lib/types';
import { workspace, type Tree } from '~/lib/workspaceClient';

import { useDraft } from './StudioLive';
import { WorkspaceFrame } from './WorkspaceFrame';

export function EditorApplication({
    source,
    commit,
    slide,
    program,
    layout,
    scale,
    wall
}: {
    source: string;
    commit: string;
    slide: string;
    program?: SlideProgram;
    layout: StageLayout;
    scale: number;
    wall: string | null;
}) {
    const { data, refetch } = useQuery({
        queryKey: ['draft-stills', source],
        queryFn: () => workspace<Tree>(source, 'tree'),
        retry: false,
        refetchInterval: 12000
    });
    useEffect(() => {
        const changed = (event: Event) => {
            if ((event as CustomEvent).detail === source) void refetch();
        };
        window.addEventListener('vizzy:source', changed);
        return () => window.removeEventListener('vizzy:source', changed);
    }, [source, refetch]);
    const application = !!program || data?.entries.some((e) => e.kind === 'application');
    const draft = useDraft(source, application ? data?.version : undefined);
    const [placement, setPlacement] = useState(() =>
        navigateEditorSlide(undefined, commit, slide, program)
    );
    const next = navigateEditorSlide(placement, commit, slide, program);
    if (next !== placement) setPlacement(next);
    if (!application || (!wall && !draft.hash)) return null;
    const { columns, rows, screenWidth, screenHeight } = layout;
    return (
        <div
            className="pointer-events-none absolute top-0 left-0 origin-top-left"
            style={{
                transform: 'scale(' + scale + ')',
                width: screenWidth * columns,
                height: screenHeight * rows
            }}
        >
            {Array.from({ length: columns * rows }, (_, index) => {
                const col = index % columns,
                    row = Math.floor(index / columns);
                return (
                    <Tile key={index} col={col} row={row} layout={layout}>
                        <WorkspaceFrame
                            editor
                            key={wall ? placement.key : draft.hash}
                            project={wall ? source.split(':')[0] : source}
                            entry={
                                placement.name ? 'slide/' + placement.name : 'application/Project'
                            }
                            commit={commit}
                            wall={wall ?? undefined}
                            preview={wall ? undefined : draft.hash}
                            context={{ col, row, layout }}
                            slide={placement.event}
                        />
                    </Tile>
                );
            })}
        </div>
    );
}

function Tile({
    col,
    row,
    layout,
    children
}: {
    col: number;
    row: number;
    layout: StageLayout;
    children: React.ReactNode;
}) {
    const host = useRef<HTMLDivElement>(null);
    const [visible, show] = useState(false);
    useEffect(() => {
        const observer = new IntersectionObserver(([e]) => show(e.isIntersecting), {
            root: host.current!.closest('#slate')
        });
        observer.observe(host.current!);
        return () => observer.disconnect();
    }, []);
    const { screenWidth: w, screenHeight: h } = layout;
    return (
        <div
            ref={host}
            className="absolute overflow-hidden"
            style={{ width: w, height: h, left: w * col, top: h * row }}
        >
            {visible && children}
        </div>
    );
}
