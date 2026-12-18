import { describe, expect, test } from 'bun:test';

import { sourceEntryOf, sourceFileOf, useSourceRequest } from './sourceRequest';
import type { LayerWithEditorState } from './types';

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
const web = (url: string) => ({ numericId: 1, type: 'web', url, config }) as LayerWithEditorState;

describe('Split source requests', () => {
    test('a live element names its workspace entry', () => {
        expect(sourceEntryOf(web('vizzy:element/Welcome'))).toBe('element/Welcome');
        expect(sourceEntryOf(web('vizzy:slide/Intro'))).toBe('slide/Intro');
    });

    test('web pages and other layers have no source', () => {
        expect(sourceEntryOf(web('https://example.com'))).toBeNull();
        expect(sourceEntryOf(web('vizzy:'))).toBeNull();
        expect(sourceEntryOf(undefined)).toBeNull();
        expect(
            sourceEntryOf({ ...web('vizzy:element/Welcome'), type: 'text' } as LayerWithEditorState)
        ).toBeNull();
    });

    test('an entry resolves to the file that declares it', () => {
        const entries = [
            { kind: 'element', name: 'Welcome', path: 'elements/Welcome.tsx' },
            { kind: 'slide', name: 'Welcome', path: 'slides/Welcome/screen.tsx' }
        ];
        expect(sourceFileOf(entries, 'element/Welcome')).toBe('elements/Welcome.tsx');
        expect(sourceFileOf(entries, 'slide/Welcome')).toBe('slides/Welcome/screen.tsx');
        expect(sourceFileOf(entries, 'element/Missing')).toBeNull();
    });

    test('asking again for the same file is a new request', () => {
        const { ask } = useSourceRequest.getState();
        ask({ entry: 'element/Welcome' });
        const first = useSourceRequest.getState().request!;
        ask({ entry: 'element/Welcome' });
        const second = useSourceRequest.getState().request!;
        expect(second.id).not.toBe(first.id);
        ask({ create: 'element' });
        expect(useSourceRequest.getState().request).toMatchObject({ create: 'element' });
    });
});
