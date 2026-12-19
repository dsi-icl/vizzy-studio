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
// Optional first-line identity travels with the source in Git.
export function entryId(text: string) {
    return /^\uFEFF?\/\/[ \t]*@vizzy-id[ \t]+([A-Za-z][A-Za-z0-9_-]*)[ \t]*(?:\r?\n|$)/.exec(
        text
    )?.[1];
}
export function discover(paths: string[], ids?: ReadonlyMap<string, string | undefined>) {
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
    for (const e of entries) {
        if (e.kind === 'slide' || e.kind === 'element') e.name = ids?.get(e.path) ?? e.name;
    }
    for (const e of entries) {
        if (e.kind === 'controller' && e.path.startsWith('slides/')) {
            const directory = e.path.slice(0, e.path.lastIndexOf('/') + 1);
            e.name =
                entries.find((other) => other.kind === 'slide' && other.path.startsWith(directory))
                    ?.name ?? e.name;
        }
    }
    return entries;
}
