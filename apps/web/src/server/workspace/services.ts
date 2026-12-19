import type { diagnostics } from './diagnostics';
import { routing } from './routing';
import type { Release } from './runs';
import { serviceState } from './serviceState';

type Current = Awaited<ReturnType<typeof diagnostics>>['current'];

/**
 * Which report is being built: Run's, for administrators only (decision 60), or the Overview and
 * Versions summary, which never looks up or carries a standby.
 */
export type ReportDetail = 'run' | 'overview';

/**
 * The services of the primary release with their state, restart count and run. Run's report also
 * carries the warm standby a gateway acknowledged, for its service details.
 */
export function services(
    project: string,
    release: Release | undefined,
    walls: number,
    current: Current,
    detail: ReportDetail
) {
    return Object.entries(release?.services ?? {}).map(([name, config]) => {
        const run = current.find((r) => r.id === project + ':service:' + name);
        const state = serviceState(run, config, walls > 0, release?._id);
        // A gateway other than the owner holding a fresh copy of this release's checkpoint.
        const copy =
            detail === 'run' && config.warm && release && state.status === 'Running'
                ? routing.standby(project + ':service:' + name, release._id)
                : undefined;
        const standby = copy && copy.node !== run?.workerNode ? copy : null;
        return { name, ...config, ...state, run, standby };
    });
}
