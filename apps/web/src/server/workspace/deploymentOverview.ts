type Report = {
    stages: unknown;
    walls: unknown;
    revisions: unknown;
    services: { name: string; status: string }[];
};

/**
 * What a project's editors read of its runtime on Overview and Versions: releases, the walls showing
 * them, per-version problems and each service's name and state. Runs, leases, logs and service
 * details stay in the full report, which only administrators receive (decision 60).
 */
export function deploymentOverview<R extends Report>(report: R) {
    return {
        stages: report.stages as R['stages'],
        walls: report.walls as R['walls'],
        revisions: report.revisions as R['revisions'],
        services: report.services.map(({ name, status }) => ({ name, status }))
    };
}

/** The runtime report a person receives: the full one for administrators, else the overview. */
export function runtimeFor<R extends Report>(report: R, administrator: boolean) {
    return administrator ? report : deploymentOverview(report);
}
