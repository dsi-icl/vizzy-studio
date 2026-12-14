import type { BackendEvent, TaskEvent } from './index.js';
export function createSimulation<State = unknown>(options: {
    backend: (state: State, event: BackendEvent) => unknown;
    functions?: Record<string, (input: never, state: never, tasks: never) => unknown>;
    tasks?: Record<string, (event: TaskEvent, previous: never) => unknown>;
    wall?: string;
}): {
    tick(
        event?: Partial<Pick<BackendEvent, 'commands' | 'transitions' | 'feeds' | 'slide'>>
    ): Promise<unknown>;
    task(name: string): Promise<unknown>;
    call(name: string, input?: unknown): Promise<unknown>;
    publicState(): unknown;
    snapshot(): { state: unknown; records: unknown[]; tasks: Record<string, unknown> };
};
