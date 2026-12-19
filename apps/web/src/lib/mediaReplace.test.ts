import { describe, expect, test } from 'bun:test';

import { replaceMediaSource } from './mediaReplace';
import type { LayerWithEditorState } from './types';

type Image = Extract<LayerWithEditorState, { type: 'image' }>;
type Video = Extract<LayerWithEditorState, { type: 'video' }>;

const config = {
    cx: 400,
    cy: 300,
    width: 640,
    height: 360,
    rotation: 12,
    scaleX: 1,
    scaleY: 1,
    zIndex: 7,
    visible: true,
    opacity: 0.6
};
const image = {
    numericId: 42,
    type: 'image',
    name: 'harbour-photo',
    url: '/api/assets/harbour.png',
    blurhash: 'old',
    filters: { brightness: 1.2 },
    deepZoom: { url: '/api/assets/harbour.dzi' },
    config
} as unknown as Image;
const video = {
    numericId: 43,
    type: 'video',
    name: 'surf',
    url: '/api/assets/surf.mp4',
    blurhash: 'old',
    duration: 30,
    stillImage: '/api/assets/surf.jpg',
    playback: { status: 'playing', anchorMediaTime: 12.5, loop: true },
    config
} as unknown as Video;

describe('replaceMediaSource', () => {
    test('an image takes the new file and keeps its box, name, id and look', () => {
        const next = replaceMediaSource(image, { kind: 'image', url: 'tide.png', blurhash: 'new' });
        expect(next.url).toBe('/api/assets/tide.png');
        expect(next.blurhash).toBe('new');
        expect(next.config).toEqual(config);
        expect(next.numericId).toBe(42);
        expect(next.name).toBe('harbour-photo');
        expect((next as unknown as { filters: unknown }).filters).toEqual({ brightness: 1.2 });
        // The old file's deep-zoom pyramid does not describe the new file.
        expect('deepZoom' in next).toBe(false);
    });

    test('a video restarts the new file and keeps its play state', () => {
        const next = replaceMediaSource(video, {
            kind: 'video',
            url: '/api/assets/tide.mp4',
            duration: 8,
            previewUrl: '/api/assets/tide.jpg'
        });
        expect(next.url).toBe('/api/assets/tide.mp4');
        expect(next.duration).toBe(8);
        expect(next.stillImage).toBe('/api/assets/tide.jpg');
        expect(next.playback).toEqual({
            status: 'playing',
            anchorMediaTime: 0,
            loop: true
        } as never);
        expect(next.config).toEqual(config);
        expect(next.name).toBe('surf');
    });

    test('an image only takes an image and a video only a video', () => {
        expect(() => replaceMediaSource(image, { kind: 'video', url: 'a.mp4' })).toThrow(
            'An image can only be replaced by another image.'
        );
        expect(() => replaceMediaSource(video, { kind: 'image', url: 'a.png' })).toThrow(
            'A video can only be replaced by another video.'
        );
    });
});
