// Shared by the isolated Studio compiler and the SDK's local Bun build process.
globalThis.invoke = async ({ sources, entries, sdk }) => {
    const { posix } = await import('node:path');
    const files = new Map(sources);
    const programs = [];
    for (const entry of entries) {
        const client = ['element', 'slide', 'application', 'controller'].includes(entry.kind);
        const wrapper =
            "import run from './" +
            entry.path +
            "';" +
            (client
                ? 'const mounted=Promise.resolve(run(globalThis.vizzyContext||{})).then(node=>{if(node!=null)document.body.replaceChildren(node)});globalThis.vizzyWaitUntil?.(mounted);'
                : entry.kind === 'backend' || entry.kind === 'task'
                  ? 'import {bindStorage} from "@dsi-icl/vizzy-sdk";globalThis.invoke=bindStorage(run,' +
                    (entry.kind === 'backend') +
                    ');'
                  : 'globalThis.invoke=run;');
        const dependencies = new Set();
        const result = await Bun.build({
            entrypoints: ['vizzy:root'],
            format: 'iife',
            sourcemap: client ? 'none' : 'external',
            target: 'browser',
            throw: false,
            env: 'disable',
            jsx: { runtime: 'classic', factory: 'h' },
            plugins: [
                {
                    name: 'virtual-source-only',
                    setup(build) {
                        build.onResolve({ filter: /.*/ }, (args) => {
                            if (!args.importer && args.path === 'vizzy:root')
                                return { namespace: 'code', path: 'root' };
                            // Pre-registry projects used the installation-only package name.
                            if (args.path === '@dsi-icl/vizzy-sdk' || args.path === '@vizzy/sdk')
                                return { namespace: 'code', path: 'sdk' };
                            if (!args.path.startsWith('./') && !args.path.startsWith('../'))
                                throw Error('Use relative imports or @dsi-icl/vizzy-sdk');
                            const base = posix.join(posix.dirname(args.importer), args.path);
                            const path = [
                                base,
                                base + '.tsx',
                                base + '.ts',
                                base + '/index.ts',
                                base + '/index.tsx'
                            ].find((p) => files.has(p));
                            if (!path || !/\.(tsx?|jsx?|json)$/.test(path))
                                throw Error('Unknown module ' + args.path);
                            if (path !== entry.path) dependencies.add(path);
                            return { namespace: 'code', path };
                        });
                        build.onLoad({ filter: /.*/, namespace: 'code' }, (args) => ({
                            contents:
                                args.path === 'root'
                                    ? wrapper
                                    : args.path === 'sdk'
                                      ? sdk
                                      : files.get(args.path),
                            loader: args.path.endsWith('.json')
                                ? 'json'
                                : args.path.endsWith('x')
                                  ? 'tsx'
                                  : 'ts'
                        }));
                    }
                }
            ]
        });
        if (!result.success || result.outputs.length !== (client ? 1 : 2))
            return {
                error:
                    entry.path +
                    ' ' +
                    result.logs
                        .map(
                            (log) =>
                                (log.position
                                    ? log.position.file +
                                      ':' +
                                      log.position.line +
                                      ':' +
                                      log.position.column +
                                      ' '
                                    : '') + log.message
                        )
                        .join(' ')
                        .slice(0, 500)
            };
        const code = await result.outputs[0].text();
        let map;
        if (!client) {
            const { sources, mappings } = JSON.parse(await result.outputs[1].text());
            map = { sources, mappings };
        }
        programs.push({
            code,
            map,
            dependencies: [...dependencies].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        });
    }

    return { output: programs };
};
