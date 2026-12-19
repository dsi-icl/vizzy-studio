import { describe, expect, test } from 'bun:test';

import { publishStep, type StageContent } from './releaseChecks';

const plain: StageContent = { slides: [{ id: 's', name: 'Intro', layers: [] }] };
const program: StageContent = {
    slides: [{ id: 's', name: 'Chart', program: { kind: 'slide', name: 'Chart' }, layers: [] }]
} as StageContent;

describe('publishStep', () => {
    test('a version whose branch has pushed code opens the review', () => {
        expect(publishStep({ content: plain }, { status: 'success', commit: 'abc' })).toBe(
            'review'
        );
    });
    test('a version without code on its branch publishes directly', () => {
        expect(publishStep({ content: plain }, { status: 'success', commit: null })).toBe(
            'publish'
        );
    });
    test('an unread branch tree fails closed', () => {
        expect(publishStep({ content: plain }, { status: 'error' })).toBe('unchecked');
        expect(publishStep({ content: plain }, { status: 'pending' })).toBe('checking');
    });
    test('programs or an existing pin review without reading the tree', () => {
        expect(publishStep({ content: program }, { status: 'error' })).toBe('review');
        expect(publishStep({ content: plain, pinnedBuild: 'a1b2' }, { status: 'pending' })).toBe(
            'review'
        );
    });
});
