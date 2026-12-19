import { expect, test } from 'bun:test';

import { checkPrograms, requiresPrograms, revisionProblem } from '../../src/lib/releaseChecks';
import type { Bundle } from '../../src/server/workspace/build';
import { compareRevision, describePrograms } from '../../src/server/workspace/comparison';
test('a release requires every placement, correct program types and matching controls', () => {
    const catalog = [
        { kind: 'slide', name: 'Globe', parameters: { zoom: { default: 2, min: 1, max: 9 } } },
        { kind: 'element', name: 'Clock' }
    ];
    const content = {
        slides: [
            {
                id: 'one',
                name: 'Opening',
                program: { kind: 'slide' as const, name: 'Globe', parameters: { zoom: 5 } },
                layers: [{ type: 'web', url: 'vizzy:element/Clock' }]
            }
        ]
    };
    expect(requiresPrograms(content)).toBe(true);
    expect(() => checkPrograms(content, catalog)).not.toThrow();
    expect(() => checkPrograms(content, [])).toThrow(/Globe.*Clock/);
    content.slides[0].program.parameters.zoom = 20;
    expect(() => checkPrograms(content, catalog)).toThrow('zoom');
    expect(requiresPrograms({ slides: [{ id: 'a', name: 'Blank', layers: [] }] })).toBe(false);
});

test('element settings are validated independently per placement against the pinned build', () => {
    const layer = { type: 'web', url: 'vizzy:element/Clock', programValues: { size: 5 } };
    const content = {
        slides: [
            { id: 'a', name: 'Intro', layers: [layer, { ...layer, programValues: { size: 1 } }] }
        ]
    };
    const entry = {
        name: 'Clock',
        kind: 'element',
        parameters: { size: { default: 2, min: 1, max: 8 } }
    };
    expect(() => checkPrograms(content, [entry])).not.toThrow();
    layer.programValues.size = 20;
    expect(() => checkPrograms(content, [entry])).toThrow(/Intro.*Clock.*size/);
    expect(() => checkPrograms(content, [{ ...entry, parameters: {} }])).toThrow(
        /Unknown parameter/
    );
});
test('release comparison distinguishes slide edits, executable changes and task schedules', () => {
    const content = {
        slides: [
            {
                id: 'a',
                name: 'First',
                layers: [{ type: 'web', numericId: 5, url: 'vizzy:element/Clock' }]
            }
        ]
    };
    const bundle: Bundle = {
        sdk: 1,
        programs: [
            {
                path: 'elements/Clock.tsx',
                kind: 'element',
                name: 'Clock',
                parameters: {},
                storage: undefined,
                code: 'one',
                dependencies: ['lib/time.ts'],
                map: undefined
            }
        ],
        schedules: { Summary: 60 }
    };
    const before = { content, bundle };
    const after = structuredClone(before);
    expect(compareRevision(before, after)).toEqual([]);
    after.content.slides[0].name = 'Revised';
    after.bundle.programs[0].code = 'two';
    after.bundle.schedules.Summary = 120;
    expect(compareRevision(before, after).map((c) => c.label)).toEqual([
        'Slide 1 · Revised',
        'element/Clock',
        'Schedule · Summary every 120s'
    ]);
    expect(describePrograms(before)[0]).toMatchObject({
        uses: ['First · layer 5'],
        dependencies: ['lib/time.ts']
    });
    expect(compareRevision(before, { content }).map((c) => c.action)).toEqual([
        'Removed',
        'Removed'
    ]);
});

test('a slides-only release has no code to miss', () => {
    expect(revisionProblem('canvas', undefined)).toBeNull();
    expect(revisionProblem(null, undefined)).toBeNull();
    expect(revisionProblem(undefined, undefined)).toBe('Presentation revision unavailable');
    expect(revisionProblem('bundle-a', undefined)).toBe('Missing code release');
    expect(revisionProblem('bundle-a', { artifact: 'bundle-b' })).toBe(
        'Build differs from sealed revision'
    );
    expect(revisionProblem('bundle-a', { artifact: 'bundle-a' })).toBeNull();
});
