/** Retry only the failed step. The runner owns timers so disabling a show cancels retries. */
export async function runTransition(
    step: () => Promise<void>,
    current: () => boolean,
    retry: (delay: number, error: unknown) => void,
    failures: number
): Promise<boolean> {
    if (!current()) return false;
    try {
        await step();
        return current();
    } catch (error) {
        if (current()) retry(Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)), error);
        return false;
    }
}
