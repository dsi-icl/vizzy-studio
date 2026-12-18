import { describe, expect, test } from 'bun:test';

import { assetForUrl } from '~/lib/mediaReveal';
import type { LayerWithEditorState } from '~/lib/types';

import { selectionTagOf } from './SelectionTag';

const config = {
    cx: 0,
    cy: 0,
    width: 10,
    height: 10,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 1,
    visible: true
};
const layer = (fields: Record<string, unknown>) =>
    ({ numericId: 1, config, ...fields }) as LayerWithEditorState;
const files = { entries: [{ kind: 'element', name: 'Welcome', path: 'elements/Welcome.tsx' }] };
const assets = [
    { url: 'same.png', name: 'wave.png' },
    { url: 'same.png', name: 'harbour-photo.png' },
    { url: 'clip.mp4', name: 'tide.mp4' }
];

describe('selection name tag (decision 85)', () => {
    test('a live element shows its file name and opens it in Split', () => {
        expect(
            selectionTagOf(layer({ type: 'web', url: 'vizzy:element/Welcome' }), files, [])
        ).toEqual({ kind: 'source', label: 'Welcome.tsx', entry: 'element/Welcome' });
    });

    test('media shows the file it was placed from, even when uploads share bytes', () => {
        expect(
            selectionTagOf(
                layer({ type: 'image', url: '/api/assets/same.png', name: 'harbour-photo' }),
                files,
                assets
            )
        ).toMatchObject({ kind: 'media', label: 'harbour-photo.png', url: '/api/assets/same.png' });
        expect(assetForUrl(assets, '/api/assets/same.png')?.name).toBe('wave.png');
        expect(assetForUrl(assets, 'clip.mp4', 'tide')?.name).toBe('tide.mp4');
    });

    test('other layers show their name only', () => {
        expect(
            selectionTagOf(
                layer({
                    type: 'shape',
                    shape: 'oval',
                    fill: '',
                    strokeColor: '',
                    strokeDash: [],
                    strokeWidth: 1
                }),
                files,
                assets
            )
        ).toEqual({ kind: 'name', label: 'Oval' });
        expect(
            selectionTagOf(layer({ type: 'web', url: 'https://example.com' }), files, assets)
        ).toEqual({ kind: 'name', label: 'https://example.com' });
    });
});
