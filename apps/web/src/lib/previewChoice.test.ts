import { describe, expect, test } from 'bun:test';

import { previewChoice } from './previewChoice';

const stage = { columns: 2, rows: 1, screenWidth: 1920, screenHeight: 1080 };
const dual = { layoutTemplate: stage, connectedNodes: 2, livePreviewAllowed: true };

describe('live preview wall choices', () => {
    test('an online Laboratory wall requires a different stage', () => {
        expect(
            previewChoice(stage, {
                ...dual,
                connectedNodes: 4,
                layoutTemplate: { ...stage, rows: 2 }
            })
        ).toEqual({
            status: '4 screens online',
            reason: 'Requires 2×2 · 1920×1080 per screen'
        });
    });
    test('matching grid dimensions still require the same pixel resolution', () => {
        expect(
            previewChoice(stage, {
                ...dual,
                layoutTemplate: { ...stage, screenWidth: 1280, screenHeight: 720 }
            }).reason
        ).toContain('1280×720');
    });
    test('connection state is independent of eligibility', () => {
        expect(previewChoice(stage, dual)).toEqual({ status: '2 screens online', reason: null });
        expect(previewChoice(stage, { ...dual, connectedNodes: 0 })).toEqual({
            status: 'Offline',
            reason: null
        });
        expect(previewChoice(stage, { ...dual, livePreviewAllowed: false })).toEqual({
            status: '2 screens online',
            reason: 'Live preview disabled'
        });
    });
});
