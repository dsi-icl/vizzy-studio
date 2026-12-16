import { WorkspaceError } from './store';

// Persistent wall processes cannot consume the last slots for short-lived work.
export const defaults = { backend: 8, request: 2, preview: 6, reserve: 2 };
export const limits = { ...defaults, input: 256000, output: 64012 };
export const budgetKeys = Object.keys(defaults) as (keyof typeof defaults)[];
export function validBudget(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 16;
}
export function previewCapacity(capacity: number, cores: number, memory: number) {
    return Math.max(
        0,
        Math.min(
            capacity - limits.reserve,
            Math.floor(cores),
            Math.floor(memory / (256 * 1024 * 1024))
        )
    );
}
type Pool = 'backend' | 'request';
export function projectPool() {
    const usage = new Map<string, number>();
    function available(project: string, pool: Pool) {
        return used(project, pool) < (project.endsWith(':preview') ? limits.preview : limits[pool]);
    }
    function used(project: string, pool: Pool) {
        return usage.get(pool + ':' + project) ?? 0;
    }
    function reserve(project: string, pool: Pool) {
        if (!available(project, pool))
            throw new WorkspaceError('Project ' + pool + ' capacity reached', 503);
        const key = pool + ':' + project;
        usage.set(key, (usage.get(key) ?? 0) + 1);
        let closed = false;
        return () => {
            if (closed) return;
            closed = true;
            const left = usage.get(key)! - 1;
            if (left) usage.set(key, left);
            else usage.delete(key);
        };
    }
    return { available, reserve, used };
}

export function failure(error: unknown) {
    if (error instanceof WorkspaceError) {
        if (error.status === 504) return 'execution deadline';
        if (error.status === 413) return 'message size';
        if (error.status === 503)
            return error.message.includes('capacity') ? 'capacity' : 'runner unavailable';
    }
    return 'execution failed';
}
