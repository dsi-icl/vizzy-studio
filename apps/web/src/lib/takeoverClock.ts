/**
 * The takeover countdown (decision 93) is the time left on the server's request, not a local
 * timer. The server sends its expiry and its own clock; the local deadline keeps the same time
 * left whatever this device's clock says.
 */
export function takeoverDeadline(pending: { expiresAt: number; now: number }, receivedAt: number) {
    const window = Math.max(0, pending.expiresAt - pending.now);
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
