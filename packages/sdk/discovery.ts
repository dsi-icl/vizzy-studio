export const kinds = [
    'element',
    'slide',
    'application',
    'controller',
    'backend',
    'service',
    'function',
    'task'
] as const;
export type Kind = (typeof kinds)[number];
export function discover(paths: string[]) {
    const entries: { kind: Kind; name: string; path: string }[] = [];
    for (const path of paths.sort()) {
        const match =
            /^(elements|slides|server\/functions|server\/services|tasks)\/([A-Za-z][A-Za-z0-9_-]*)(?:\/(index|screen|controller))?\.tsx?$/.exec(
                path
            );
        if (match) {
            const [, dir, name, role] = match;
            const kind: Kind =
                dir === 'elements'
                    ? 'element'
                    : dir === 'slides'
                      ? role === 'controller'
                          ? 'controller'
                          : 'slide'
                      : dir === 'server/services'
                        ? 'service'
                        : dir === 'tasks'
                          ? 'task'
                          : 'function';
            if (role && role !== 'index' && dir !== 'slides') continue;
            entries.push({ kind, name, path });
        } else if (
            /^project\/(screen|controller)\.tsx?$/.test(path) ||
            path === 'server/index.ts'
        ) {
            entries.push({
                kind: path.startsWith('server/')
                    ? 'backend'
                    : path.includes('controller')
                      ? 'controller'
                      : 'application',
                name: 'Project',
                path
            });
        }
    }
    return entries;
}
