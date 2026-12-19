import { describe, expect, test } from 'bun:test';

import { layerName } from './layerNames';
import type { LayerWithEditorState } from './types';

const text = (textHtml: string) =>
    ({ numericId: 1, type: 'text', textHtml, config: {} }) as LayerWithEditorState;

describe('text layer names', () => {
    test('a name given with Rename wins (decision 89)', () => {
        expect(
            layerName({
                ...text('<p>Hello</p>'),
                config: { label: 'Title' }
            } as LayerWithEditorState)
        ).toBe('Title');
    });

    test('paragraphs are separated, not run together', () => {
        expect(layerName(text('<p><strong>Visual harness</strong></p><p>text · shape</p>'))).toBe(
            'Visual harness text · shape'
        );
    });

    test('entities read as their characters and spacing collapses', () => {
        expect(layerName(text('<p>Fish&nbsp;&amp;   chips &lt;3</p>'))).toBe('Fish & chips <3');
    });

    test('a long text is cut to 40 characters and an empty one is named Text', () => {
        expect(layerName(text('<p>' + 'a'.repeat(50) + '</p>'))).toBe('a'.repeat(40));
        expect(layerName(text('<p></p>'))).toBe('Text');
    });
});
