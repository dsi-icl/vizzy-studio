/**
 * Autosave for the loop editor (GAL-63/69). Edits save a moment after the last one, one write at a
 * time, each against the version the previous write returned, so the server can refuse a write
 * made from an older copy. Leaving the editor saves what is still waiting.
 */

/** The server's refusal of a write made against an older version of the loop. */
export const STALE_LOOP_MESSAGE = 'Someone else changed this loop. Reload to see their changes.';

/**
 * How long one save may take before the editor stops waiting and offers *Try again*. There is no
 * shared request timeout for server functions; a loop save is one small document write, so 15 s
 * leaves room for a slow network without leaving "Saving…" up for good.
 */
export const SAVE_TIMEOUT_MS = 15_000;
export const SAVE_TIMEOUT_MESSAGE = 'Saving took too long. Try again.';

export type AutosaveState =
    | { kind: 'idle' }
    | { kind: 'saving' }
    | { kind: 'saved'; at: number }
    | { kind: 'failed'; message: string }
    | { kind: 'stale' };

export interface AutosaveTimers {
    set: (run: () => void, ms: number) => unknown;
    clear: (handle: unknown) => void;
}

export interface AutosaveOptions<T> {
    /** The version of the loop this editor opened. */
    version: number;
    delayMs: number;
    /**
     * Write `value` if the loop is still at `expected`; resolves to the new version. `keepalive`
     * asks for a request that outlives the page (the save on leaving); `signal` aborts a save
     * that took longer than the timeout.
     */
    write: (
        value: T,
        expected: number,
        request: { signal: AbortSignal; keepalive: boolean }
    ) => Promise<number>;
    timeoutMs?: number;
    onState: (state: AutosaveState) => void;
    timers?: AutosaveTimers;
    now?: () => number;
}

export interface Autosave<T> {
    /** An edit: save it a moment after the last one. */
    change: (value: T) => void;
    /** Save now what is waiting, after any write already under way. */
    flush: () => void;
    /**
     * The page is going away: send what is waiting now, in a request that survives the unload.
     * It cannot wait for a write under way, so the server's version check decides.
     */
    leave: () => void;
    /** Try the failed save again. */
    retry: () => void;
}

const realTimers: AutosaveTimers = {
    set: (run, ms) => setTimeout(run, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
};

export function isStaleLoopError(error: unknown) {
    return error instanceof Error && error.message === STALE_LOOP_MESSAGE;
}

export function createAutosave<T>(options: AutosaveOptions<T>): Autosave<T> {
    const timers = options.timers ?? realTimers;
    const now = options.now ?? Date.now;
    const timeoutMs = options.timeoutMs ?? SAVE_TIMEOUT_MS;
    let version = options.version;
    let waiting: { value: T } | null = null;
    let timer: unknown = null;
    let writing = false;
    let stale = false;
    /** The write whose answer the editor waits for; a timed-out write's answer comes too late. */
    let current = 0;

    const cancelTimer = () => {
        if (timer !== null) timers.clear(timer);
        timer = null;
    };

    const run = (keepalive = false) => {
        cancelTimer();
        if (stale || !waiting || (writing && !keepalive)) return;
        const { value } = waiting;
        waiting = null;
        const token = ++current;
        writing = true;
        options.onState({ kind: 'saving' });
        const controller = new AbortController();
        const deadline = keepalive
            ? null
            : timers.set(() => {
                  if (token !== current) return;
                  current++;
                  controller.abort();
                  writing = false;
                  // Keep the newest edit for a retry.
                  waiting ??= { value };
                  options.onState({ kind: 'failed', message: SAVE_TIMEOUT_MESSAGE });
              }, timeoutMs);
        const done = () => {
            if (deadline !== null) timers.clear(deadline);
        };
        options.write(value, version, { signal: controller.signal, keepalive }).then(
            (next) => {
                done();
                if (token !== current) {
                    // Landed after the editor stopped waiting: a retry goes against it.
                    if (!writing && next > version) version = next;
                    return;
                }
                writing = false;
                version = next;
                // Edits made while this one was written go next, against the new version.
                if (waiting) run();
                else options.onState({ kind: 'saved', at: now() });
            },
            (error: unknown) => {
                done();
                if (token !== current) return;
                writing = false;
                // Keep the newest edit for a retry.
                waiting ??= { value };
                if (isStaleLoopError(error)) {
                    stale = true;
                    options.onState({ kind: 'stale' });
                    return;
                }
                options.onState({
                    kind: 'failed',
                    message: error instanceof Error ? error.message : 'Could not save the loop'
                });
            }
        );
    };

    return {
        change: (value) => {
            if (stale) return;
            waiting = { value };
            options.onState({ kind: 'saving' });
            cancelTimer();
            timer = timers.set(run, options.delayMs);
        },
        flush: () => run(),
        leave: () => run(true),
        retry: () => run()
    };
}
