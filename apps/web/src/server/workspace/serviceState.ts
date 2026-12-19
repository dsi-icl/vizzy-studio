/** What a service run reports to the Run page; `diagnostics` reads these fields. */
type ServiceRun = {
    paused?: boolean;
    error: boolean;
    active: boolean;
    updated: number | null;
    release?: string;
    ready: boolean;
    recoveries: number;
};

/**
 * A service's state on the Run page (OPS-59). A run whose last attempt failed is Crashed; Vizzy
 * restarts it from its checkpoint, and `restarts` counts those restarts.
 */
export function serviceState(
    run: ServiceRun | undefined,
    config: { mode?: string },
    onWalls: boolean,
    release: string | undefined
) {
    const status = run?.paused
        ? 'Paused'
        : config.mode === 'demand' && !onWalls
          ? 'Waiting for wall'
          : run?.error
            ? 'Crashed'
            : !run?.active
              ? run?.updated
                  ? 'Lease expired'
                  : 'Waiting for worker'
              : run.release !== release || !run.ready
                ? 'Starting'
                : 'Running';
    return { status, restarts: run?.recoveries ?? 0 };
}
