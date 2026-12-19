import { useEffect, useState, useRef } from 'react';

import { frameStats } from '~/lib/timingProbe';
import type { WallEngine } from '~/lib/wallEngine';

export function TimingOverlay({
    previewing,
    engine,
    col,
    row
}: {
    previewing: boolean;
    engine: WallEngine;
    col: number;
    row: number;
}) {
    const [visible, set] = useState(false);
    const output = useRef<HTMLOutputElement>(null);
    useEffect(() => {
        const timer = setInterval(() => set(engine.showDiagnostics()), 250);
        return () => clearInterval(timer);
    }, [engine]);
    useEffect(() => {
        if (!visible) return;
        let id = 0,
            previous = 0,
            last = 0,
            summary = '';
        const gaps: number[] = [];
        const frame = (time: number) => {
            if (!engine.showDiagnostics()) {
                set(false);
                return;
            }
            if (previous) gaps.push(time - previous);
            previous = time;
            if (time - last >= 1000) {
                const { p95, max } = frameStats(gaps);
                const videos = Array.from(
                    document.querySelectorAll('video'),
                    (v) => v.currentTime.toFixed(3) + (v.readyState < 3 ? ' buffering' : '')
                );
                summary =
                    'p95 ' +
                    p95.toFixed(1) +
                    ' ms  max ' +
                    max.toFixed(1) +
                    ' ms  ' +
                    videos.join(' ') +
                    ' ' +
                    (engine.spatialShadow?.summary() ?? '');
                gaps.length = 0;
                last = time;
            }
            if (output.current)
                output.current.textContent =
                    (previewing ? 'Studio preview · ' : '') +
                    'C' +
                    col +
                    ' R' +
                    row +
                    '  60 Hz reference ' +
                    Math.floor(engine.getServerTime() * 0.06) +
                    '  ' +
                    summary;
            id = requestAnimationFrame(frame);
        };
        id = requestAnimationFrame(frame);
        return () => cancelAnimationFrame(id);
    }, [engine, col, row, visible, previewing]);
    return visible ? (
        <output
            aria-live="off"
            ref={output}
            className="pointer-events-none absolute top-4 left-4 z-[1000001] bg-black/90 px-[18px] py-[14px] font-mono text-[26px] whitespace-pre text-white"
        />
    ) : null;
}
