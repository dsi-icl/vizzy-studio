import { createImageDeepZoomLayerDescriptor } from '../../apps/web/src/lib/mediaUtils';
import type { SlideProgram } from '../../apps/web/src/lib/types';
import { layerConfig } from '../fixtures.mjs';
import type { Sample } from './seamMedia';

export function seamSlides(samples: Sample[], assetId: (name: string) => string, now: number) {
    const cx = 1920,
        cy = 1080;
    const full = layerConfig(cx, cy, cx * 2, cy * 2, 1);
    const motion = {
        easing: 'smooth',
        repeat: true,
        frames: [-1, 1, -1].map((direction, i) => ({
            at: i * 2200,
            dx: direction * 320,
            dy: direction * 100,
            turn: direction * 12,
            opacity: 1
        }))
    };
    const text = {
        numericId: 4,
        type: 'text',
        config: layerConfig(cx, cy, 2200, 400, 4, { motion }),
        textHtml:
            '<p style="text-align:center;font-family:Inter;font-size:220px;color:#ffcb68"><strong>SCREEN SYNC</strong></p>'
    };
    const slides: {
        name: string;
        layers: unknown[];
        program?: SlideProgram;
    }[] = [];
    for (const sample of samples) {
        const { name, url, mimeType } = sample;
        if (mimeType === 'font/woff2') continue;
        const video = mimeType.startsWith('video/');
        const timed = /\.(gif|apng)$/.test(name);
        const layer = {
            numericId: 2,
            name,
            url: '/api/assets/' + url,
            config: { ...full, ...(timed ? { timedImage: true } : {}) }
        };
        slides.push({
            name: sample.deepZoom ? 'Deep Zoom · 17 tiles' : name,
            layers: [
                video
                    ? {
                          ...layer,
                          type: 'video',
                          loop: true,
                          duration: 2,
                          rvfcActive: false,
                          playback: { status: 'playing', anchorMediaTime: 0, anchorServerTime: now }
                      }
                    : {
                          ...layer,
                          type: 'image',
                          ...(sample.deepZoom
                              ? {
                                    deepZoom: createImageDeepZoomLayerDescriptor({
                                        ...sample,
                                        id: assetId(name)
                                    })
                                }
                              : {})
                      }
            ]
        });
    }
    slides.push({
        name: 'SDK · moving trace',
        layers: [
            {
                type: 'web',
                numericId: 2,
                config: full,
                url: 'vizzy:element/Trace',
                proxy: false,
                scale: 1
            }
        ]
    });
    for (const cue of ['teal', 'amber'])
        slides.push({
            name: 'Persistent bands · ' + cue,
            program: { kind: 'slide', name: 'Bands', cue },
            layers: [text]
        });
    for (const backgroundType of ['solid', 'waves', 'particle', 'i-pattern'] as const) {
        const background = {
            kind: 'builtin' as const,
            style: backgroundType,
            backgroundColor: '#081426',
            atmosphereColor: '#183956',
            motifColor1: '#10968c',
            motifColor2: '#8057ce',
            noiseSeed: 42,
            speedFactor: 1
        };
        const shape = {
            type: 'shape',
            numericId: 2,
            config: layerConfig(cx, cy, 2100, 1040, 2, { motion }),
            shape: backgroundType === 'solid' ? 'rectangle' : 'oval',
            fill: 'transparent',
            strokeColor: '#52e0cf',
            strokeDash: [],
            strokeWidth: 20
        };
        slides.push({
            name: 'Motion · ' + backgroundType,
            program: background,
            layers: [shape, text]
        });
    }
    slides.push({
        name: 'Diagonal alignment',
        layers: [
            {
                type: 'line',
                numericId: 2,
                config: full,
                line: [0, 0, 3840, 2160],
                strokeColor: '#ffcb68',
                strokeWidth: 20,
                strokeDash: []
            }
        ]
    });
    slides.push({
        name: 'Map · London',
        layers: [
            {
                type: 'map',
                numericId: 2,
                config: full,
                style: 'protomaps-dark',
                view: { longitude: -0.175, latitude: 51.5, zoom: 12, pitch: 0, bearing: 0 }
            }
        ]
    });
    return slides.map((slide, order) => ({ ...slide, id: 'dev-seams-' + order, order }));
}
