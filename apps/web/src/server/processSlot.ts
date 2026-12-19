/** A long-lived server part held once per process, with the stop of its current holder. */
export type ProcessSlot<T> = { current?: T; stop: () => Promise<void> };
/** Every process slot by key. Tests set and clear slots here directly. */
export const processSlots = process as unknown as Record<string, ProcessSlot<unknown> | undefined>;

/** The process's slot under `key`, if a server part claimed it. */
export function processSlot<T>(key: string) {
    return processSlots[key] as ProcessSlot<T> | undefined;
}

/**
 * Hold a process-wide slot for a long-lived server part. A dev server reload evaluates the server
 * modules again in the same process, so an earlier holder runs code from before the reload: stop
 * it and replace it. `retired` settles once the earlier holder's stop has finished, so the new
 * holder starts only after the earlier one released what it held.
 */
export function claimProcessSlot<T>(key: string, name: string, stop: () => Promise<void>) {
    const previous = processSlots[key];
    const slot: ProcessSlot<T> = { stop };
    processSlots[key] = slot;
    const retired = (previous?.stop() ?? Promise.resolve()).catch((error) =>
        console.warn('[' + name + '] Earlier instance did not stop cleanly', error)
    );
    return { slot, retired };
}
