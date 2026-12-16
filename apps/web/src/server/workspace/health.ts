import { compile } from './build';
import { executionMode, runtimeSlots } from './isolate';

async function check() {
    const mode = executionMode();
    const { free } = runtimeSlots();
    if (!free) return { mode, free, state: 'busy' };
    try {
        const bundle = await compile(
            new Map([['project/controller.tsx', 'export default () => null']])
        );
        if (!bundle.programs.some((p) => p.kind === 'controller' && p.code)) throw Error();
        return { mode, free, state: 'ready' };
    } catch {
        return { mode, free, state: 'unavailable' };
    }
}

let cached: { until: number; probe: ReturnType<typeof check> } | undefined;
export function programHealth() {
    if (!cached || cached.until <= Date.now()) {
        cached = { until: Date.now() + 10000, probe: check() };
    }
    return cached.probe;
}
