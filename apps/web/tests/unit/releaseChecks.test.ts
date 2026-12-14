import { expect, test } from 'bun:test';

import { checkPrograms, requiresPrograms } from '../../src/lib/releaseChecks';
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
