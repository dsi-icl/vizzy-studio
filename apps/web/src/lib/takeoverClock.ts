/**
 * The takeover countdown (decision 93) is the time left on the server's request, not a local
 * timer. The server sends the time left; the device counts it down from when the message arrived,
 * so a device clock running ahead or behind changes nothing (GAL-45).
 */
export function takeoverDeadline(pending: { remainingMs: number }, receivedAt: number) {
    const window = Math.max(0, pending.remainingMs);
    return { deadline: receivedAt + window, window };
}

/** Whole seconds left, rounded up, and the fraction of the window still to run. */
export function takeoverLeft(clock: { deadline: number; window: number }, at: number) {
    const left = Math.max(0, clock.deadline - at);
    return {
        seconds: Math.ceil(left / 1000),
        fraction: clock.window ? Math.min(1, left / clock.window) : 0
    };
}
