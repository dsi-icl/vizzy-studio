import { test, expect } from 'bun:test';

import { navigateEditorSlide, navigateSlide, type Placement } from '../../src/lib/slideNavigation';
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

test('editor navigation advances on slide changes only and resets for a new commit', () => {
    const a = navigateEditorSlide(undefined, 'head', 'A', undefined, 100);
    expect(a.event).toMatchObject({ sequence: 1, reason: 'mount', previous: null });
    const b = navigateEditorSlide(a, 'head', 'B', undefined, 200);
    expect(b.event).toMatchObject({
        sequence: 2,
        reason: 'navigate',
        previous: { id: 'A' },
        current: { id: 'B' },
        effectiveAt: 200
    });
    expect(navigateEditorSlide(b, 'head', 'B', undefined, 300)).toBe(b);
    const back = navigateEditorSlide(b, 'head', 'A', undefined, 400);
    expect(back.key).toBe(a.key);
    expect(back.event).toMatchObject({ sequence: 3, previous: { id: 'B' }, current: { id: 'A' } });
    const other = navigateEditorSlide(back, 'release', 'A', undefined, 500);
    expect(other.event).toMatchObject({
        sequence: 1,
        launchId: 'release',
        reason: 'mount',
        previous: null
    });
});

test('live editor backgrounds carry cues and parameters across slides and honour restart', () => {
    const globe = {
        kind: 'slide' as const,
        name: 'Globe',
        cue: 'start',
        parameters: { angle: 10 }
    };
    const a = navigateEditorSlide(undefined, 'head', 'a', globe);
    const b = navigateEditorSlide(a, 'head', 'b', { ...globe, cue: 'next' });
    expect(b.key).toBe(a.key);
    expect(b.event.previous).toEqual(a.event.current);
    expect(b.event.current).toEqual({ id: 'b', cue: 'next', parameters: { angle: 10 } });
    const updated = navigateEditorSlide(b, 'head', 'b', {
        ...globe,
        cue: 'next',
        parameters: { angle: 20 }
    });
    expect(updated.event.sequence).toBe(3);
    expect(updated.event.current.parameters.angle).toBe(20);
    const restart = navigateEditorSlide(updated, 'head', 'c', { ...globe, restart: true });
    expect(restart.key).not.toBe(updated.key);
    expect(navigateEditorSlide(restart, 'head', 'c', { ...globe, restart: true })).toBe(restart);
    expect(navigateEditorSlide(restart, 'head', 'd').name).toBeUndefined();
});
