import { describe, expect, test } from 'bun:test';

import {
    backgroundFromLayer,
    moveCommitBackgrounds,
    moveSlideBackground
} from '../../../../packages/db/src/collections/slideBackgrounds';
import { SlideProgramSchema } from '../../src/lib/types';

const config = (zIndex: number, visible = true) => ({
    cx: 960,
    cy: 540,
    width: 1920,
    height: 1080,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex,
    visible
});

const styleLayer = (overrides: Record<string, unknown> = {}) => ({
    numericId: 1,
    type: 'background',
    config: config(0),
    backgroundType: 'waves',
    backgroundColor: '#081426',
    atmosphereColor: '#183956',
    motifColor1: '#10968c',
    motifColor2: '#8057ce',
    noiseSeed: 42,
    speedFactor: 1.5,
    ...overrides
});

const shape = { numericId: 2, type: 'shape', shape: 'rectangle', config: config(1) };

describe('background style layers become the slide background (decision 88)', () => {
    test('keeps the style, colours, seed and speed', () => {
        const background = backgroundFromLayer(styleLayer());
        expect(background).toEqual({
            kind: 'builtin',
            style: 'waves',
            backgroundColor: '#081426',
            atmosphereColor: '#183956',
            motifColor1: '#10968c',
            motifColor2: '#8057ce',
            noiseSeed: 42,
            speedFactor: 1.5
        });
        expect(SlideProgramSchema.parse(background)).toEqual(background);
    });

    test('fills what an old layer left out with the defaults that layer kind used', () => {
        const background = backgroundFromLayer({ type: 'background', backgroundType: 'stripes' });
        expect(background).toEqual({
            kind: 'builtin',
            style: 'i-pattern',
            backgroundColor: '#0a0a14',
            atmosphereColor: '#1a1a3a',
            motifColor1: '#2a1a4a',
            motifColor2: '#0a2a3a',
            noiseSeed: 0,
            speedFactor: 1
        });
    });

    test('clamps a seed and speed the schema would refuse', () => {
        const background = backgroundFromLayer(styleLayer({ noiseSeed: 12345.6, speedFactor: 99 }));
        expect([background.noiseSeed, background.speedFactor]).toEqual([9999, 20]);
        expect(SlideProgramSchema.safeParse(background).success).toBe(true);
    });

    test('moves a visible style layer out of the layers', () => {
        const { slide, changed } = moveSlideBackground({
            id: 'a',
            layers: [styleLayer(), shape]
        });
        expect(changed).toBe(true);
        expect(slide.layers).toEqual([shape]);
        expect(slide.program).toEqual(backgroundFromLayer(styleLayer()));
    });

    test('drops a hidden style layer without giving the slide a background', () => {
        const { slide, changed } = moveSlideBackground({
            id: 'a',
            layers: [styleLayer({ config: config(0, false) }), shape]
        });
        expect(changed).toBe(true);
        expect(slide.layers).toEqual([shape]);
        expect('program' in slide).toBe(false);
    });

    test('a slide that runs a screen program keeps it and loses the style layer', () => {
        const program = { kind: 'slide', name: 'Globe', cue: 'London' };
        const { slide } = moveSlideBackground({ id: 'a', program, layers: [styleLayer()] });
        expect(slide.program).toEqual(program);
        expect(slide.layers).toEqual([]);
    });

    test('leaves a slide without style layers untouched', () => {
        const input = { id: 'a', layers: [shape] };
        const { slide, changed } = moveSlideBackground(input);
        expect(changed).toBe(false);
        expect(slide).toBe(input);
    });

    test('a working copy drops the checkpoints of the slides it rewrote and its undo history', () => {
        const doc = {
            content: {
                slides: [
                    { id: 'a', layers: [styleLayer(), shape] },
                    { id: 'b', layers: [shape] }
                ]
            },
            canvasCheckpoints: [
                { slideId: 'a', fingerprint: 'x', update: 'u' },
                { slideId: 'b', fingerprint: 'y', update: 'v' }
            ],
            canvasHistory: 'h'
        };
        const plan = moveCommitBackgrounds(doc)!;
        expect(plan.slides).toBe(1);
        const slides = plan.update.$set['content.slides'];
        expect(slides[0].layers).toEqual([shape]);
        expect(slides[0].program.style).toBe('waves');
        expect(slides[1]).toBe(doc.content.slides[1]);
        expect(plan.update.$set.canvasCheckpoints).toEqual([
            { slideId: 'b', fingerprint: 'y', update: 'v' }
        ]);
        expect(plan.update.$unset).toEqual({ canvasHistory: '' });
    });

    test('a saved version has no canvas fields to touch', () => {
        const plan = moveCommitBackgrounds({
            content: { slides: [{ id: 'a', layers: [styleLayer()] }] }
        })!;
        expect(Object.keys(plan.update.$set)).toEqual(['content.slides']);
        expect('$unset' in plan.update).toBe(false);
    });

    test('a commit without style layers needs nothing', () => {
        expect(
            moveCommitBackgrounds({ content: { slides: [{ id: 'b', layers: [shape] }] } })
        ).toBeNull();
    });
});
