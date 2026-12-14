import { z } from '~/lib/zod';
export const kinds = [
    'element',
    'slide',
    'application',
    'controller',
    'backend',
    'function',
    'task'
] as const;
export type Kind = (typeof kinds)[number];
export function discover(paths: string[]) {
    const entries: { kind: Kind; name: string; path: string }[] = [];
    for (const path of paths.sort()) {
        const match =
            /^(elements|slides|server\/functions|tasks)\/([A-Za-z][A-Za-z0-9_-]*)(?:\/(index|screen|controller))?\.tsx?$/.exec(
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
export const workspaceSettings = z
    .object({
        sdk: z.literal(1),
        boundTasks: z.array(z.string()).max(200).optional(),
        schedules: z.record(
            z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/),
            z.number().int().min(60).max(31536000)
        )
    })
    .strict();
export type Settings = z.infer<typeof workspaceSettings>;
export function manifest(
    files: Map<string, string>,
    settings: Settings = { sdk: 1, schedules: {} }
) {
    const entries = discover([...files.keys()]);
    const names = new Set<string>();
    for (const e of entries) {
        const key = e.kind + '/' + e.name;
        if (names.has(key)) throw Error('Duplicate workspace entry ' + key);
        names.add(key);
    }
    for (const task of Object.keys(settings.schedules))
        if (!names.has('task/' + task)) throw Error('Unknown scheduled task ' + task);
    return { ...settings, entries };
}
export function scaffold(kind: Kind, name: string) {
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) throw Error('Use a name beginning with a letter');
    const path = {
        element: 'elements/' + name + '.tsx',
        slide: 'slides/' + name + '/screen.tsx',
        application: 'project/screen.tsx',
        controller: 'project/controller.tsx',
        backend: 'server/index.ts',
        function: 'server/functions/' + name + '.ts',
        task: 'tasks/' + name + '.ts'
    }[kind];
    const text =
        kind === 'slide'
            ? [
                  "import { defineElement, h, onSlideChange } from '@vizzy/sdk'",
                  '',
                  'export const parameters = {',
                  "  title: { label: 'Title', default: '" + name + "' },",
                  "  size: { label: 'Font size (vw)', default: 6, min: 1, max: 30 }",
                  '} as const;',
                  '',
                  'export default defineElement(() => {',
                  '  const root = <main style="display:grid;place-items:center;height:100vh;background:#153349;color:white;font:6vw system-ui">' +
                      name +
                      '</main>',
                  '  onSlideChange(({ current }) => {',
                  "    root.textContent = String(current.parameters.title ?? '" + name + "')",
                  "    root.style.fontSize = String(current.parameters.size ?? 6) + 'vw'",
                  '  })',
                  '  return root',
                  '})',
                  ''
              ].join('\n')
            : kind === 'element'
              ? [
                    "import { defineElement, h } from '@vizzy/sdk'",
                    "export const parameters = { title: { label: 'Title', default: '" +
                        name +
                        "' } } as const;",
                    'export default defineElement(({parameters: values}) => (',
                    '  <main style="display:grid;place-items:center;height:100vh;background:#153349;color:white;font:6vw system-ui">{values?.title ?? parameters.title.default}</main>',
                    '))',
                    ''
                ].join('\n')
              : kind === 'backend'
                ? 'export default (state = {}, event) => ({ ...state, lastEvent: event })\n'
                : kind === 'task'
                  ? 'export default (job, previous) => ({ runs: (previous?.runs ?? 0) + 1, time: Date.now() })\n'
                  : kind === 'function'
                    ? 'export default (input, state) => ({ input, state, time: Date.now() })\n'
                    : 'import { defineElement, h } from \'@vizzy/sdk\'\n\nexport default defineElement(() => (\n  <main style="display:grid;place-items:center;height:100vh;background:#153349;color:white;font:6vw system-ui">' +
                      name +
                      '</main>\n))\n';
    return { path, text };
}
