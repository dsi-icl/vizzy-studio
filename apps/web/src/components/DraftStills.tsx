import { queryOptions, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { SlideEvent } from '~/lib/slideNavigation';
import { workspace, type Tree } from '~/lib/workspaceClient';

import { useDraft } from './StudioLive';
import { WorkspaceFrame } from './WorkspaceFrame';

// Keep complex scenes from starting dozens of GPU contexts in one frame.
const waiting = new Set<() => void>();
let running = 0;
function nextCapture() {
    while (running < 2 && waiting.size) {
        const first = waiting.values().next().value!;
        waiting.delete(first);
        running++;
        first();
    }
}
/** The working copy's file tree the editor draws stills from, refreshed in the background. */
export const draftTreeQueryOptions = (source: string) =>
    queryOptions({
        queryKey: ['draft-stills', source],
        queryFn: () => workspace<Tree>(source, 'tree'),
        refetchInterval: 12000,
        retry: false
    });

export type Capture = {
    key: string;
    entry: string;
    cue?: string;
    params: Record<string, string | number | boolean>;
    width: number;
    height: number;
};
export function DraftStills({
    source,
    items,
    slide,
    onImage
}: {
    source: string;
    items: Capture[];
    slide: string;
    onImage: (key: string, image?: ImageBitmap) => void;
}) {
    const { data, refetch } = useQuery(draftTreeQueryOptions(source));
    const draft = useDraft(source, data?.entries.length ? data.version : undefined);
    useEffect(() => {
        const changed = (e: Event) => {
            if ((e as CustomEvent).detail === source) void refetch();
        };
        window.addEventListener('vizzy:source', changed);
        return () => window.removeEventListener('vizzy:source', changed);
    }, [source, refetch]);
    if (!draft.hash) return null;
    return (
        <div
            aria-hidden
            inert
            className="pointer-events-none fixed inset-0 overflow-hidden opacity-0"
        >
            {items.map((item) => (
                <Still
                    key={item.key}
                    source={source}
                    hash={draft.hash!}
                    slide={slide}
                    item={item}
                    onImage={onImage}
                />
            ))}
        </div>
    );
}
function Still({
    source,
    hash,
    slide,
    item,
    onImage
}: {
    source: string;
    hash: string;
    slide: string;
    item: Capture;
    onImage: (key: string, image?: ImageBitmap) => void;
}) {
    const host = useRef<HTMLDivElement>(null);
    const [done, finish] = useState('');
    const [slot, grant] = useState('');
    useEffect(() => {
        if (done === hash) return;
        const start = () => grant(hash);
        waiting.add(start);
        nextCapture();
        return () => {
            if (!waiting.delete(start)) running--;
            nextCapture();
        };
    }, [done, hash]);
    const [ready, setReady] = useState('');
    const scale = Math.min(1, 960 / item.width, 540 / item.height);
    const screenWidth = Math.max(1, Math.round(item.width * scale)),
        screenHeight = Math.max(1, Math.round(item.height * scale));
    useEffect(
        () => () => {
            onImage(item.key);
        },
        [item.key, onImage]
    );
    useEffect(() => {
        if (ready !== hash) return;
        let alive = true;
        const { port1, port2 } = new MessageChannel();
        const timer = setTimeout(() => {
            port1.onmessage = ({ data }) => {
                port1.close();
                if (alive) finish(hash);
                if (!(data instanceof ImageBitmap)) return;
                if (alive && data.width <= 1280 && data.height <= 720) onImage(item.key, data);
                else data.close();
            };
            host.current
                ?.querySelector('iframe')
                ?.contentWindow?.postMessage('capture-background', '*', [port2]);
        }, 380);
        return () => {
            alive = false;
            clearTimeout(timer);
            port1.close();
            port2.close();
        };
    }, [ready, hash, item.key, onImage]);
    const [started] = useState(Date.now);
    useEffect(() => {
        if (slot !== hash || done === hash) return;
        const stop = setTimeout(() => finish(hash), 7000);
        return () => clearTimeout(stop);
    }, [hash, slot, done]);
    if (done === hash || slot !== hash) return null;
    const event: SlideEvent = {
        launchId: hash,
        sequence: 1,
        effectiveAt: started,
        reason: 'mount',
        previous: null,
        current: { id: slide, cue: item.cue, parameters: item.params }
    };
    return (
        <div
            ref={host}
            className="absolute top-0 left-0"
            style={{ width: screenWidth, height: screenHeight }}
        >
            <WorkspaceFrame
                key={hash}
                project={source}
                entry={item.entry}
                context={{
                    parameters: item.params,
                    layout: { rows: 1, columns: 1, screenWidth, screenHeight },
                    row: 0,
                    col: 0
                }}
                preview={hash}
                slide={event}
                stillPreview
                ready={() => setReady(hash)}
            />
        </div>
    );
}
