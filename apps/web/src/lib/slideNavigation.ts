import type { GSMessage, SlideProgram } from './types';
export type Navigation = NonNullable<Extract<GSMessage, { type: 'hydrate' }>['navigation']>;
export type SlideView = {
    id: string;
    cue?: string;
    parameters: NonNullable<SlideProgram['parameters']>;
};
export type SlideEvent = Navigation & {
    current: SlideView;
    previous: SlideView | null;
    reason: 'mount' | 'navigate' | 'resync';
};
export type Placement = { event: SlideEvent; name?: string; key: string; commit: string };
export function navigateSlide(
    last: Placement | undefined,
    next: { slideId?: string; commitId?: string; program?: SlideProgram; navigation?: Navigation }
): Placement | undefined {
    const { slideId, commitId, program, navigation } = next;
    if (!slideId || !commitId || !navigation) return undefined;
    const same = last && last.commit === commitId && last.event.launchId === navigation.launchId;
    if (same && last.event.sequence >= navigation.sequence) return last;
    const keep = same && last.name === program?.name && !program?.restart;
    const current = { id: slideId, cue: program?.cue, parameters: program?.parameters ?? {} };
    const event: SlideEvent = {
        ...navigation,
        current,
        previous: same ? last.event.current : null,
        reason: !same
            ? 'mount'
            : navigation.sequence === last.event.sequence + 1
              ? 'navigate'
              : 'resync'
    };
    return {
        commit: commitId,
        name: program?.name,
        event,
        key: keep
            ? last.key
            : JSON.stringify([navigation.launchId, commitId, program?.name, navigation.sequence])
    };
}

// Studio has no wall binding revision while editing offline. Use one sequence
// for the whole canvas so every visible tile observes the same transition.
export function navigateEditorSlide(
    last: Placement | undefined,
    commitId: string,
    slideId: string,
    effectiveAt = Date.now()
) {
    const sameCommit = last?.commit === commitId;
    if (sameCommit && last.event.current.id === slideId) return last;
    return navigateSlide(last, {
        commitId,
        slideId,
        navigation: {
            launchId: commitId,
            sequence: sameCommit ? last.event.sequence + 1 : 1,
            effectiveAt
        }
    })!;
}
