type Report = {
    stages: unknown;
    walls: unknown;
    revisions: unknown;
    media: unknown;
    services: { name: string; status: string }[];
    recent: { workerNode?: unknown; generation?: unknown; sequence?: unknown }[];
};

/** Which gateway owns a run and its lease generation: Run's leases table, administrators only. */
type Owner = 'workerNode' | 'generation' | 'sequence';

/**
 * What a project's editors read of its runtime on Overview and Versions: releases, the walls showing
 * them, per-version problems, the project's own media processing counts, each service's name and
 * state, and recent task and service activity without the owning gateway or lease generation. Logs,
 * leases, current runs and service details stay in the full report, which only administrators
 * receive (decision 60; OPS-P-170, OPS-P-177).
 */
export function deploymentOverview<R extends Report>(report: R) {
    return {
        stages: report.stages as R['stages'],
        walls: report.walls as R['walls'],
        revisions: report.revisions as R['revisions'],
        media: report.media as R['media'],
        services: report.services.map(({ name, status }) => ({ name, status })),
        recent: report.recent.map(
            ({ workerNode: _node, generation: _generation, sequence: _sequence, ...row }) => row
        ) as Omit<R['recent'][number], Owner>[]
    };
}
