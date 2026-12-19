'use client';

import type { StageLayout } from '@repo/db/schema';
import { useEffect, useRef } from 'react';

import { BACKGROUND_T_SPEED, BACKGROUND_TICK_MS } from '~/lib/backgroundNoise';
import { paintBuiltIn } from '~/lib/builtInBackgrounds';
import { backgroundSample } from '~/lib/playbackTiming';
import type { BuiltInBackground } from '~/lib/types';

interface WallBackgroundCanvasProps {
    background: BuiltInBackground;
    col: number;
    row: number;
    getNow: (frame: number) => number;
    layout: StageLayout;
}

/** A slide's built-in background, live on one wall screen (decision 88). */
export function WallBackgroundCanvas({
    background,
    col,
    row,
    getNow,
    layout
}: WallBackgroundCanvasProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const getNowRef = useRef(getNow);
    useEffect(() => {
        getNowRef.current = getNow;
    }, [getNow]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const draw = (at: number) =>
            paintBuiltIn(
                canvas,
                background,
                {
                    col,
                    row,
                    columns: 1,
                    rows: 1,
                    t: (at / 1000) * BACKGROUND_T_SPEED * background.speedFactor
                },
                layout
            );
        if (background.style === 'solid') {
            draw(0);
            return;
        }

        const waves = background.style === 'waves';
        const particles = background.style === 'particle';
        // Waves and particles need higher redraw cadence to avoid visible stepping.
        const baseTickMs = waves ? 90 : particles ? 85 : BACKGROUND_TICK_MS;
        const minTickMs = waves ? 50 : particles ? 45 : 200;
        const tickMs = Math.max(minTickMs, baseTickMs / Math.max(background.speedFactor, 0.1));
        // All panels paint the same server-time bucket, even after a late mount or stall.
        let last = -Infinity;
        let id = 0;
        const paint = (frame: number) => {
            const at = backgroundSample(getNowRef.current(frame), tickMs);
            if (at !== last) {
                draw(at);
                last = at;
            }
            id = requestAnimationFrame(paint);
        };
        paint(performance.now());
        return () => cancelAnimationFrame(id);
    }, [background, col, row, layout]);

    return (
        <canvas
            ref={canvasRef}
            width={layout.screenWidth}
            height={layout.screenHeight}
            style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: `${layout.screenWidth}px`,
                height: `${layout.screenHeight}px`,
                zIndex: 0,
                imageRendering: 'auto',
                pointerEvents: 'none'
            }}
        />
    );
}
