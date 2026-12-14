import type { Plugin } from 'vite';
export interface VizzyOptions {
    /** Workspace directory relative to the Vite root, or an absolute path. */
    root?: string;
    /** Workspace-relative POSIX entry path. Defaults to project/screen.tsx. */
    entry?: string;
    /** Run the local server/index.ts simulation instead of mocks. */
    simulate?: boolean;
    /** Bun executable for the shared workspace compiler. */
    bun?: string;
}
export function vizzy(options?: VizzyOptions): Plugin;
