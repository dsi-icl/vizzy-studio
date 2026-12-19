type Halt = () => Promise<void>;
/** A long-lived server part held once per process, with the stop of its current holder. */
export type ProcessSlot<T> = {
    current?: T;
    stop: Halt;
    /** The start function of a part held through `holdProcessSlot`, and its outcome. */
    start?: unknown;
    started?: Promise<Halt | undefined>;
};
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
export function claimProcessSlot<T>(key: string, name: string, stop: Halt) {
    const previous = processSlots[key];
    const slot: ProcessSlot<T> = { stop };
    processSlots[key] = slot;
    const retired = (previous?.stop() ?? Promise.resolve()).catch((error) =>
        console.warn('[' + name + '] Earlier instance did not stop cleanly', error)
    );
    return { slot, retired };
}

/**
 * Run a server part's loops once per process. `start` runs only after the earlier holder fully
 * stopped, and returns the part's own stop. A repeated call with the same `start`, from the same
 * module evaluation, keeps the running part; a reloaded module's `start` replaces it. The
 * returned stop is idempotent and settles once the part has stopped.
 */
export function holdProcessSlot(
    key: string,
    name: string,
    start: () => Halt | undefined | Promise<Halt | undefined>
) {
    const held = processSlots[key];
    if (held?.start === start && held.started) return { stop: held.stop, started: held.started };
    let stopping: Promise<void> | undefined;
    const stop = (): Promise<void> => (stopping ??= started.then((halt) => halt?.()));
    const { slot, retired } = claimProcessSlot(key, name, stop);
    const started = retired.then(() => (stopping ? undefined : start()));
    Object.assign(slot, { start, started });
    return { stop, started };
}
