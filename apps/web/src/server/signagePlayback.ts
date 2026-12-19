import type { SignagePlayback as Playback } from '@repo/db/collections';
import type { SignageSlideEntry } from '@repo/db/documents';

type Address = NonNullable<Playback['current']>;

/** What the planner needs of a loop: its configuration revision and what it plays. */
export interface LoopConfiguration {
    updatedAt: number;
    entries: SignageSlideEntry[];
    defaultDisplayDurationMs: number;
    defaultGapDurationMs: number;
}

/**
 * Carry the checkpoint across a configuration save (GAL-63, GAL-69). Saving a loop never restarts
 * it: the playing entry keeps its phase and deadline wherever it now sits in the list. Only when
 * that entry is gone does the loop move on, to whatever now follows its old position.
 */
function rebase(show: LoopConfiguration, previous: Playback): Playback {
    const config = show.updatedAt;
    const index = show.entries.findIndex(
        (entry) =>
            entry.id === previous.entryId &&
            previous.current !== null &&
            entry.projectId === previous.current.projectId &&
            entry.slideId === previous.current.slideId
    );
    if (index >= 0) return { ...previous, config, index };
    // The playing entry was removed or changed: its old position now holds the next one.
    const next = Math.min(Math.max(previous.index, 0), show.entries.length) - 1;
    return {
        ...previous,
        config,
        index: next,
        entryId: null,
        current: null,
        deadline: new Date(0)
    };
}

/**
 * The next checkpoint of a loop at `now`. `resolve` finds the released slide an entry plays, or
 * null when it cannot play.
 */
export async function advance(
    show: LoopConfiguration,
    checkpoint: Playback | undefined,
    now: number,
    resolve: (entry: SignageSlideEntry) => Promise<Address | null>
): Promise<Playback> {
    const config = show.updatedAt;
    const existing =
        checkpoint === undefined
            ? undefined
            : checkpoint.config === config
              ? checkpoint
              : rebase(show, checkpoint);
    if (existing && existing.deadline.getTime() > now) return existing;
    if (existing?.current && existing.phase === 'display') {
        const gap = show.entries[existing.index].gapDurationMs ?? show.defaultGapDurationMs;
        if (gap > 0) return { ...existing, phase: 'gap', deadline: new Date(now + gap) };
    }
    for (let offset = 1; offset <= show.entries.length; offset++) {
        const index = ((existing?.index ?? -1) + offset) % show.entries.length;
        const entry = show.entries[index];
        const current = await resolve(entry);
        if (current)
            return {
                config,
                current,
                entryId: entry.id,
                index,
                phase: 'display',
                deadline: new Date(now + (entry.displayDurationMs ?? show.defaultDisplayDurationMs))
            };
    }
    return {
        config,
        current: null,
        entryId: null,
        index: -1,
        phase: 'display',
        deadline: new Date(now + 30000)
    };
}
