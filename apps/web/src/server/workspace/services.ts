import type { diagnostics } from './diagnostics';
import { routing } from './routing';
import type { Release } from './runs';

type Current = Awaited<ReturnType<typeof diagnostics>>['current'];

/**
 * The services of the primary release with their state and run. `administrator` adds the warm
 * standby a gateway acknowledged, for Run's service details (decision 60).
 */
export function services(
    project: string,
    release: Release | undefined,
    walls: number,
    current: Current,
    administrator: boolean
) {
    return Object.entries(release?.services ?? {}).map(([name, config]) => {
        const run = current.find((r) => r.id === project + ':service:' + name);
        const status = run?.paused
            ? 'Paused'
            : config.mode === 'demand' && !walls
              ? 'Waiting for wall'
              : run?.error
                ? 'Retrying'
                : !run?.active
                  ? run?.updated
                      ? 'Lease expired'
                      : 'Waiting for worker'
                  : run.release !== release?._id || !run.ready
                    ? 'Starting'
                    : 'Running';
        // A gateway other than the owner holding a fresh copy of this release's checkpoint.
        const copy =
            administrator && config.warm && release && status === 'Running'
                ? routing.standby(project + ':service:' + name, release._id)
                : undefined;
        const standby = copy && copy.node !== run?.workerNode ? copy : null;
        return { name, ...config, status, run, standby };
    });
}
