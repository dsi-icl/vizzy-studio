type Cleanup = () => void | Promise<unknown>;

// Wait for every sibling before releasing a dependency, including on rejection.
export async function settleCleanup(actions: Cleanup[]) {
    const results = await Promise.allSettled(
        actions.map((action) => Promise.resolve().then(action))
    );
    const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    if (failures.length) throw new AggregateError(failures, 'Shutdown step failed');
}

export async function drainGateway(steps: {
    workers: Cleanup[];
    requests: Cleanup;
    flush: Cleanup[];
    leave: Cleanup;
    disconnect: Cleanup;
}) {
    const errors: unknown[] = [];
    const run = async (actions: Cleanup[]) => {
        try {
            await settleCleanup(actions);
        } catch (error) {
            errors.push(error);
        }
    };
    await Promise.all([run(steps.workers), run([steps.requests]).then(() => run(steps.flush))]);
    await run([steps.leave]);
    await run([steps.disconnect]);
    if (errors.length) throw new AggregateError(errors, 'Gateway shutdown failed');
}
