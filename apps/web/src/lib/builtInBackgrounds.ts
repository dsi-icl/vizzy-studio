import type { StageLayout } from '@repo/db/schema';

import { renderBackgroundNoise } from './backgroundNoise';
import { renderBackgroundParticle } from './backgroundParticle';
import { renderBackgroundWaves } from './backgroundWave';
import type { BuiltInBackground, BuiltInStyle } from './types';

/** The built-in backgrounds as the picker lists them (decision 88). */
export const BUILT_IN_LABELS: Record<Exclude<BuiltInStyle, 'solid'>, string> = {
    waves: 'Waves',
    particle: 'Particles',
    'i-pattern': 'I pattern'
};

/** A new built-in background in the given style, with Vizzy's default colours. */
export function builtInBackground(
    style: BuiltInStyle,
    from?: Partial<BuiltInBackground>
): BuiltInBackground {
    return {
        kind: 'builtin',
        style,
        backgroundColor: from?.backgroundColor ?? '#0a0a14',
        atmosphereColor: from?.atmosphereColor ?? '#1a1a3a',
        motifColor1: from?.motifColor1 ?? '#2a1a4a',
        motifColor2: from?.motifColor2 ?? '#0a2a3a',
        noiseSeed: from?.noiseSeed ?? 0,
        speedFactor: from?.speedFactor ?? 1
    };
}

/**
 * Paints a built-in background at time `t` onto `canvas`: one screen (`span` 1 × 1 at `col`,
 * `row`) on a wall, or the whole wall for a still.
 */
export function paintBuiltIn(
    canvas: HTMLCanvasElement,
    background: BuiltInBackground,
    at: { col: number; row: number; columns: number; rows: number; t: number },
    layout: StageLayout
) {
    const { col, row, columns, rows, t } = at;
    if (background.style === 'solid') {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = background.backgroundColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else if (background.style === 'waves')
        renderBackgroundWaves(canvas, background, col, row, t, columns, rows, layout);
    else if (background.style === 'particle')
        renderBackgroundParticle(canvas, background, col, row, t, columns, rows, layout);
    else renderBackgroundNoise(canvas, background, col, row, t, columns, rows, layout);
}
