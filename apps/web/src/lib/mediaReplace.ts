import type { ImageDeepZoomLayer } from '@repo/db/schema';

import type { LayerWithEditorState } from './types';

type MediaLayer = Extract<LayerWithEditorState, { type: 'image' | 'video' }>;

/** The replacement file, as read for placement (`prepareMediaAsset`). */
export type ReplacementSource = {
    kind: 'image' | 'video';
    /** Stored file name, served under /api/assets/. */
    url: string;
    blurhash?: string;
    /** A video's poster. */
    previewUrl?: string;
    /** A video's length in seconds. */
    duration?: number;
    deepZoom?: ImageDeepZoomLayer;
};

/**
 * Replace… (decision 86): the layer shows another file and keeps everything else, its box,
 * rotation, opacity, filters, order, name and id. The new file fills the same box as the old one
 * did. An image takes only an image, a video only a video.
 */
export function replaceMediaSource<T extends MediaLayer>(layer: T, source: ReplacementSource): T {
    if (layer.type !== source.kind)
        throw new Error(
            layer.type === 'image'
                ? 'An image can only be replaced by another image.'
                : 'A video can only be replaced by another video.'
        );
    const url = '/api/assets/' + source.url.replace(/^\/api\/assets\//, '');
    if (layer.type === 'image') {
        const { deepZoom: _old, ...rest } = layer;
        return {
            ...rest,
            url,
            blurhash: source.blurhash ?? '',
            ...(source.deepZoom ? { deepZoom: source.deepZoom } : {})
        } as T;
    }
    const { stillImage: _still, ...rest } = layer;
    return {
        ...rest,
        url,
        blurhash: source.blurhash ?? '',
        duration: source.duration ?? 0,
        // The new file starts from its beginning, playing or paused as before.
        playback: { ...layer.playback, anchorMediaTime: 0 },
        ...(source.previewUrl ? { stillImage: source.previewUrl } : {})
    } as T;
}
