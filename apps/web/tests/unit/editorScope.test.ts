import { describe, expect, it } from 'bun:test';

import { keepsEditorScope } from '../../src/lib/editorScope';

const project = '6b25e9f1f0f7947fc4acd0f3';

describe('keepsEditorScope', () => {
    it('keeps the live slide between Slides, Split and Source of one project', () => {
        expect(keepsEditorScope(project, `/quarry/projects/${project}/source`)).toBe(true);
        expect(keepsEditorScope(project, `/quarry/editor/${project}`)).toBe(true);
        expect(keepsEditorScope(project, `/quarry/editor/${project}/c/s`)).toBe(true);
    });

    it('leaves it for any other page or project', () => {
        expect(keepsEditorScope(project, `/quarry/projects/${project}/versions`)).toBe(false);
        expect(keepsEditorScope(project, '/quarry/projects/other/source')).toBe(false);
        expect(keepsEditorScope(project, `/quarry/editor/${project}0/c/s`)).toBe(false);
        expect(keepsEditorScope(project, '/quarry')).toBe(false);
    });
});
