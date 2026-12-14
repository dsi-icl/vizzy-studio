import { test, expect } from 'bun:test';

import { navigateSlide, type Placement } from '../../src/lib/slideNavigation';
function move(
    last: Placement | undefined,
    sequence: number,
    name = 'Globe',
    restart = false,
    launchId = 'launch'
) {
    return navigateSlide(last, {
        commitId: 'release',
        slideId: String(sequence),
        program: name ? { kind: 'slide', name, restart, cue: 'cue' + sequence } : undefined,
        navigation: { sequence, launchId, effectiveAt: sequence * 1000 }
    })!;
}
test('same background survives navigation and repeated hydrate while explicit restart and leaving reset it', () => {
    const a = move(undefined, 1),
        b = move(a, 2);
    expect(b.key).toBe(a.key);
    expect(b.event.previous?.cue).toBe('cue1');
    expect(b.event.reason).toBe('navigate');
    expect(move(b, 2)).toBe(b);
    expect(move(b, 1)).toBe(b);
    expect(move(b, 3, 'Globe', true).key).not.toBe(b.key);
    expect(move(move(b, 3, ''), 4).key).not.toBe(b.key);
    expect(move(b, 6).event.reason).toBe('resync');
    expect(move(b, 3, 'Globe', false, 'other').event.reason).toBe('mount');
});
