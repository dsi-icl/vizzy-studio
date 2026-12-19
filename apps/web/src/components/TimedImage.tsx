import { useEffect, useRef, useState } from 'react';

import { decodeSequence, frameAt } from '~/lib/imageTimeline';
import type { WallEngine } from '~/lib/wallEngine';
export function TimedImage({
    src,
    engine,
    epoch,
    ready
}: {
    src: string;
    engine: WallEngine;
    epoch: number;
    ready: () => void;
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [fallback, setFallback] = useState(false);
    const notify = useRef(ready);
    useEffect(() => {
        notify.current = ready;
    }, [ready]);
    useEffect(() => {
        const abort = new AbortController();
        const { signal } = abort;
        let animation = 0,
            release: (() => void) | undefined;
        async function start() {
            const url = new URL(src, location.href);
            if (url.origin !== location.origin || !('ImageDecoder' in globalThis))
                throw Error('Native image');
            const response = await fetch(url, { signal });
            const bytes = Number(response.headers.get('content-length'));
            if (!response.ok || !bytes || bytes > 16 * 1024 * 1024) {
                await response.body?.cancel();
                throw Error('Native image');
            }
            const sequence = await decodeSequence(
                await response.arrayBuffer(),
                /\.gif$/i.test(url.pathname) ? 'image/gif' : 'image/png',
                signal
            );
            release = sequence.close;
            if (signal.aborted) {
                release();
                return;
            }
            const target = canvas.current!;
            target.width = sequence.frames[0].displayWidth;
            target.height = sequence.frames[0].displayHeight;
            const context = target.getContext('2d')!;
            let last = -1;
            const paint = (frame = performance.now()) => {
                const elapsed = engine.frameTime(frame) - epoch;
                const index = frameAt(sequence.ends, elapsed, sequence.repeats);
                if (index !== last) {
                    context.clearRect(0, 0, target.width, target.height);
                    context.drawImage(sequence.frames[index], 0, 0);
                    last = index;
                }
                const end = sequence.ends[sequence.ends.length - 1] * (sequence.repeats + 1);
                if (elapsed < end) animation = requestAnimationFrame(paint);
            };
            paint();
            notify.current();
        }
        void start().catch(() => {
            release?.();
            if (!signal.aborted) setFallback(true);
        });
        return () => {
            abort.abort();
            cancelAnimationFrame(animation);
            release?.();
        };
    }, [engine, epoch, src]);
    return fallback ? (
        <img alt="" className="block h-full w-full" src={src} onLoad={ready} onError={ready} />
    ) : (
        <canvas className="block h-full w-full" ref={canvas} />
    );
}
