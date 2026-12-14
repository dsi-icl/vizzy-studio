import type { Plugin } from 'vite';
export interface VizzyOptions {
    /** Workspace directory relative to the Vite root, or an absolute path. */
    root?: string;
    /** Workspace-relative POSIX entry path. Defaults to project/screen.tsx. */
    entry?: string;
    /** Set false to keep an existing homepage and use __vizzy/ for the shell. */
    shell?: boolean;
    /** Inferred from backend, functions and tasks. Set false for mocks. */
    simulate?: boolean;
    /** Bun executable for the shared workspace compiler. */
    bun?: string;
}
export function vizzy(options?: VizzyOptions): Plugin;
