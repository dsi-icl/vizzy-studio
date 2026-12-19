import { expect, test } from 'bun:test';

import {
    assetProcessingLabel,
    canPlaceAsset,
    isAssetProcessing,
    toLibraryAsset,
    transferLabel
} from './mediaUtils';
const base = { id: '1', name: 'clip', url: 'clip.mp4', mimeType: 'video/mp4' };
test('video transfer, processing, failure and placement are distinct', () => {
    const processing = toLibraryAsset({ ...base, mediaProcessing: true });
    expect(assetProcessingLabel(processing)).toBe('Transcoding video');
    expect(assetProcessingLabel(toLibraryAsset({ ...processing, mediaProgress: 42 }))).toBe(
        'Transcoding video 42%'
    );
    expect(isAssetProcessing(processing)).toBe(true);
    expect(canPlaceAsset(processing, { allowProcessing: true })).toBe(false);
    const failed = toLibraryAsset({ ...base, mediaFailed: true });
    expect(assetProcessingLabel(failed)).toBe('Processing failed');
    expect(isAssetProcessing(failed)).toBe(false);
    expect(canPlaceAsset(failed)).toBe(false);
    expect(canPlaceAsset(toLibraryAsset(base))).toBe(true);
    expect(
        assetProcessingLabel(
            toLibraryAsset({ ...base, mimeType: 'image/png', mediaProcessing: true })
        )
    ).toBe('Preparing image');
});
test('missing transfer metadata never implies ready', () => {
    expect(transferLabel({})).toBe('Transferred');
    expect(transferLabel({ xhr: { getResponseHeader: () => 'processing' } })).toContain(
        'processing'
    );
});
