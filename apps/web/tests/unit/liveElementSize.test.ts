import { describe, expect, it } from 'bun:test';

import { liveElementSize } from '../../src/lib/fitSizeToViewport';

const screen = { screenWidth: 1920, screenHeight: 1080 };

describe('liveElementSize', () => {
    it('fills one screen when the view shows the whole wall', () => {
        expect(liveElementSize(screen, { width: 3840, height: 2160 })).toEqual({
            width: 1920,
            height: 1080
        });
    });

    it('shrinks to fit a closer view', () => {
        expect(liveElementSize(screen, { width: 1000, height: 1000 })).toEqual({
            width: 900,
            height: 506
        });
    });
});
