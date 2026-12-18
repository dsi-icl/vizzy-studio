import { describe, expect, test } from 'bun:test';

import { grownTextConfig } from '../../src/lib/textLayerGeometry';

const box = {
    cx: 500,
    cy: 300,
    width: 1200,
    height: 292,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    zIndex: 1,
    visible: true
};

describe('text boxes grow to their content (pasted and edited text)', () => {
    test('a box shorter than its content grows, keeping its top edge', () => {
        const grown = grownTextConfig(box, 812);
        expect(grown?.height).toBe(812);
        expect(grown!.cy - grown!.height / 2).toBe(box.cy - box.height / 2);
    });

    test('a box that already holds its content stays as it is', () => {
        expect(grownTextConfig(box, 200)).toBeNull();
        expect(grownTextConfig(box, box.height + 1)).toBeNull();
    });
});
