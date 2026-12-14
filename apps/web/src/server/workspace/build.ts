import { manifest, type Settings } from '~/lib/workspace';

import sdk from '../../../../../packages/sdk/index.js?raw';
import { compileGuest } from './isolate';
import { parameters } from './parameters';
import { editorLimit, digest, WorkspaceError, type Head, type Repository } from './store';

// This fixed compiler runs in the same private namespaces as backend calls.
const compiler = String.raw`
globalThis.invoke=async ({sources,entries,sdk})=>{
    const {posix}=await import('node:path');
    const files=new Map(sources);
    const programs = [];
    for (const entry of entries) {
        const client = ['element', 'slide', 'application', 'controller'].includes(entry.kind);
        const wrapper =
            "import run from './" +
            entry.path +
            "';" +
            (client
                ? 'Promise.resolve(run(globalThis.vizzyContext||{})).then(node=>{if(node!=null)document.body.replaceChildren(node)})'
                : entry.kind === 'backend' || entry.kind === 'task'
                  ? 'import {bindStorage} from "@vizzy/sdk";globalThis.invoke=bindStorage(run,'+(entry.kind==='backend')+');'
                  : 'globalThis.invoke=run;');
        const dependencies=new Set();
        const result = await Bun.build({
            entrypoints: ['vizzy:root'],
            format: 'iife',
            sourcemap:client?'none':'external',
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
                            if (args.path === '@vizzy/sdk')
                                return { namespace: 'code', path: 'sdk' };
                            if (!args.path.startsWith('./') && !args.path.startsWith('../'))
                                throw Error('Use relative imports or @vizzy/sdk');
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
                            if(path!==entry.path)dependencies.add(path);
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
        if (!result.success || result.outputs.length !== (client?1:2))
            return {error:entry.path+' '+result.logs.map(log=>(log.position?log.position.file+':'+log.position.line+':'+log.position.column+' ':'')+log.message).join(' ').slice(0,500)};
        const code = await result.outputs[0].text();
        let map;
        if(!client){
            const {sources,mappings}=JSON.parse(await result.outputs[1].text());
            map={sources,mappings};
        }
        programs.push({code,map,dependencies:[...dependencies].sort()});
    }

    return {output:programs};
};
`;
export async function compile(files: Map<string, string>, settings?: Settings) {
    const config = manifest(files, settings);
    const fields = config.entries.map((e) =>
        e.kind === 'slide' || e.kind === 'element'
            ? parameters(files.get(e.path)!, e.path)
            : undefined
    );
    if (config.entries.length > 32) throw new WorkspaceError('Maximum 32 entry points');
    const response = (await compileGuest(compiler, {
        sources: [...files],
        entries: config.entries,
        sdk
    })) as {
        error?: string;
        output?: {
            dependencies: string[];
            code: string;
            map?: { sources: string[]; mappings: string };
        }[];
    };
    if (typeof response?.error === 'string')
        throw new WorkspaceError(response.error.slice(0, 600), 422);
    const output = response?.output;
    if (
        !Array.isArray(output) ||
        output.length !== config.entries.length ||
        output.some(
            (p) =>
                typeof p?.code !== 'string' ||
                !Array.isArray(p.dependencies) ||
                p.dependencies.some((d) => !files.has(d)) ||
                (p.map &&
                    (!Array.isArray(p.map.sources) ||
                        p.map.sources.some((v) => typeof v !== 'string') ||
                        typeof p.map.mappings !== 'string'))
        )
    )
        throw new WorkspaceError('Invalid compiler result', 422);
    const programs = config.entries.map((entry, i) => ({
        ...entry,
        parameters: fields[i],
        storage: entry.kind === 'backend' || entry.kind === 'task' ? 1 : undefined,
        dependencies: output[i].dependencies,
        code: output[i].code,
        map: output[i].map
    }));
    return {
        sdk: config.sdk,
        assets: Object.fromEntries(
            [...files]
                .filter(([path]) => path.startsWith('assets/'))
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                .map(([path, text]) => [path, digest(text)])
        ),
        programs,
        schedules: config.schedules,
        ...(config.boundTasks?.length ? { boundTasks: config.boundTasks } : {})
    };
}
// Older immutable releases predate the optional asset index.
type Compiled = Awaited<ReturnType<typeof compile>>;
export type Bundle = Omit<Compiled, 'assets'> &
    Partial<Pick<Compiled, 'assets'>> & { assetParts?: Record<string, string[]> };
export async function indexLargeAssets(
    repo: Pick<Repository, 'read' | 'put'>,
    entries: Head['files']
) {
    const parts: Record<string, string[]> = Object.create(null);
    for (const f of entries
        .filter((f) => f.path.startsWith('assets/') && f.size > editorLimit)
        .sort((a, b) => (a.path < b.path ? -1 : 1))) {
        const bytes = await repo.read(f.hash);
        const hashes: string[] = [];
        for (let start = 0; start < bytes.length; start += editorLimit)
            hashes.push(await repo.put(bytes.subarray(start, start + editorLimit)));
        parts[f.path] = hashes;
    }
    return parts;
}
export async function buildRevision(
    repo: Repository,
    base: Head,
    config: { version: number; value: Settings }
) {
    if (base.dirty || !base.commit)
        throw new WorkspaceError('Commit all changes before building', 409);
    if (base.files.some((f) => f.path === 'vizzy.json'))
        throw new WorkspaceError(
            'Unrecognised legacy settings. Review the file, save schedules in Studio and remove the legacy file before building.'
        );
    const assetParts = await indexLargeAssets(repo, base.files);
    const files = await repo.source(base.files.filter((f) => !assetParts[f.path]));
    let bundle;
    try {
        bundle = await compile(files, config.value);
    } catch (e) {
        if (e instanceof WorkspaceError) throw e;
        throw new WorkspaceError(
            e instanceof Error ? e.message.slice(0, 500) : 'Build failed',
            422
        );
    }
    const hash = await repo.put(
        Buffer.from(
            JSON.stringify({
                ...bundle,
                ...(Object.keys(assetParts).length ? { assetParts } : {}),
                configVersion: config.version,
                commit: base.commit
            })
        )
    );
    return {
        hash,
        commit: base.commit,
        programs: bundle.programs.map((p) => ({
            kind: p.kind,
            name: p.name,
            parameters: p.parameters
        })),
        schedules: bundle.schedules
    };
}
