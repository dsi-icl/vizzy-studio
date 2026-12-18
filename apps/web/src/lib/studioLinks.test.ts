import { describe, expect, test } from 'bun:test';

import { editLink } from './studioLinks';

const branch = 'a'.repeat(32);

describe('editLink', () => {
    test('keeps the working copy and slide on screen in Slides and Split', () => {
        const place = { branch, format: 'lab', commit: 'c1', slide: 's2' };
        expect(editLink('p', 'split', place)).toEqual({
            to: '/quarry/editor/$projectId/$commitId/$slideId',
            params: { projectId: 'p', commitId: 'c1', slideId: 's2' },
            search: { mode: 'split' }
        });
        expect(editLink('p', 'slides', place).search).toEqual({ mode: 'slides' });
    });

    test('opens a format and branch when no slide is on screen', () => {
        expect(editLink('p', 'split', { branch, format: 'lab' })).toEqual({
            to: '/quarry/editor/$projectId',
            params: { projectId: 'p' },
            search: { branch, format: 'lab', mode: 'split' }
        });
        expect(editLink('p', 'slides', { commit: 'c1', format: 'lab' }).to).toBe(
            '/quarry/editor/$projectId'
        );
    });

    test('drops main and empty values from the address', () => {
        expect(editLink('p', 'slides', { branch: '', format: '' }).search).toEqual({
            branch: undefined,
            format: undefined,
            mode: 'slides'
        });
    });

    test('Source keeps only the branch', () => {
        expect(
            editLink('p', 'source', { branch, format: 'lab', commit: 'c1', slide: 's2' })
        ).toEqual({
            to: '/quarry/projects/$projectId/source',
            params: { projectId: 'p' },
            search: { branch }
        });
    });

    test('Split and Source carry what the code editor opens; Slides does not', () => {
        const place = { commit: 'c1', slide: 's2' };
        const entry = { entry: 'element/Welcome' };
        expect(editLink('p', 'split', place, entry).search).toEqual({
            mode: 'split',
            entry: 'element/Welcome'
        });
        expect(editLink('p', 'source', place, entry).search).toEqual({
            branch: undefined,
            entry: 'element/Welcome'
        });
        expect(editLink('p', 'slides', place, entry).search).toEqual({ mode: 'slides' });
    });
});
