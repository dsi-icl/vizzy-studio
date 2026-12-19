import { dbCol } from '~/server/collections';

import { compile } from './build';
import { engineStatus, executionMode, runtimeSlots } from './isolate';

const unprojected: Record<string, string> = {
    compiler: 'Compiler',
    gateway: 'Gateway calls',
    availability: 'Availability check'
};

/** Programs whose container starts stopped on this gateway, named for Operations. */
async function stoppedPrograms() {
    const { stopped, stranded, cannotStart } = engineStatus();
    const programs = await Promise.all(
        stopped.map(async ({ program, reason, since }) => {
            const preview = program.endsWith(':preview');
            const projectId = unprojected[program] ? undefined : program.replace(/:preview$/, '');
            const project = projectId
                ? await dbCol.projects.findById(projectId).catch(() => null)
                : undefined;
            return {
                name: unprojected[program] ?? project?.name ?? projectId!,
                projectId,
                preview,
                reason,
                since
            };
        })
    );
    return { stopped: programs, stranded, cannotStart };
}

async function check() {
    const mode = executionMode();
    const { free } = runtimeSlots();
    const engine = await stoppedPrograms();
    if (!free) return { mode, free, ...engine, state: 'busy' };
    try {
        const bundle = await compile(
            new Map([['project/controller.tsx', 'export default () => null']])
        );
        if (!bundle.programs.some((p) => p.kind === 'controller' && p.code)) throw Error();
        return { mode, free, ...engine, state: 'ready' };
    } catch {
        return { mode, free, ...engine, state: 'unavailable' };
    }
}

let cached: { until: number; probe: ReturnType<typeof check> } | undefined;
export function programHealth() {
    if (!cached || cached.until <= Date.now()) {
        cached = { until: Date.now() + 10000, probe: check() };
    }
    return cached.probe;
}
