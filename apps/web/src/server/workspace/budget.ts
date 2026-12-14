import { WorkspaceError } from './store';

// Persistent wall processes cannot consume the last slots for short-lived work.
export const limits = { backend: 4, request: 2, input: 256000, output: 64012 } as const;
type Pool = 'backend' | 'request';
export function projectPool() {
    const usage = new Map<string, number>();
    function available(project: string, pool: Pool) {
        return (usage.get(pool + ':' + project) ?? 0) < limits[pool];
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
    return { available, reserve };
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
