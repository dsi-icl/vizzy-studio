import type { diagnostics } from './diagnostics';
import { routing } from './routing';
import type { Release } from './runs';
import { serviceState } from './serviceState';

type Current = Awaited<ReturnType<typeof diagnostics>>['current'];

/**
 * The services of the primary release with their state, restart count, run and the warm standby a
 * gateway acknowledged, for Run's service details. Run is for administrators only (decision 60);
 * Overview and Versions read only each service's name and state.
 */
export function services(
    project: string,
    release: Release | undefined,
    walls: number,
    current: Current
) {
    return Object.entries(release?.services ?? {}).map(([name, config]) => {
        const run = current.find((r) => r.id === project + ':service:' + name);
        const state = serviceState(run, config, walls > 0, release?._id);
        // A gateway other than the owner holding a fresh copy of this release's checkpoint.
        const copy =
            config.warm && release && state.status === 'Running'
                ? routing.standby(project + ':service:' + name, release._id)
                : undefined;
        const standby = copy && copy.node !== run?.workerNode ? copy : null;
        return { name, ...config, ...state, run, standby };
    });
}
