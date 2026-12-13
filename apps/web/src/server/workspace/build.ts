import { manifest, type Settings } from '~/lib/workspace';

import { compileGuest } from './isolate';
import { WorkspaceError, type Head, type Repository } from './store';

const sdk = String.raw`
export function defineElement(render){return render}
export function h(tag,props,...children){
 if(typeof tag==='function')return tag({...props,children});
 const node=document.createElement(tag);
 for(const [key,value] of Object.entries(props||{})){
 if(key.startsWith('on')&&typeof value==='function')node.addEventListener(key.slice(2).toLowerCase(),value);
 else node.setAttribute(key==='className'?'class':key,String(value));
 }
 node.append(...children.flat(Infinity).filter(x=>x!=null&&x!==false));
 return node;
}
export function dispatch(input){return call('#dispatch',input)}
export function call(name,input){
 const id=crypto.randomUUID();
 return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{cleanup();reject(Error('Function timeout'))},10000);
   function cleanup(){clearTimeout(timer);vizzyPort.removeEventListener('message',receive)}
   function receive(event){
     if(event.data?.id!==id)return;
     cleanup();
     if(event.data.error)reject(Error(event.data.error));else resolve(event.data.result);
   }
   vizzyPort.addEventListener('message',receive);vizzyPort.start();
   vizzyPort.postMessage({id,name,input});
 });
}
`;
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
                : 'globalThis.invoke=run;');
        const result = await Bun.build({
            entrypoints: ['vizzy:root'],
            format: 'iife',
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
        if (!result.success || result.outputs.length !== 1)
            return {error:entry.path+' '+result.logs.map(log=>log.message).join(' ').slice(0,500)};
        const code = await result.outputs[0].text();
        programs.push({ ...entry, code });
    }

    return {output:programs.map(p=>p.code)};
};
`;
export async function compile(files: Map<string, string>, settings?: Settings) {
    const config = manifest(files, settings);
    if (config.entries.length > 32) throw new WorkspaceError('Maximum 32 entry points');
    const response = (await compileGuest(compiler, {
        sources: [...files],
        entries: config.entries,
        sdk
    })) as { error?: string; output?: string[] };
    if (typeof response?.error === 'string')
        throw new WorkspaceError(response.error.slice(0, 600), 422);
    const output = response?.output;
    if (
        !Array.isArray(output) ||
        output.length !== config.entries.length ||
        output.some((code) => typeof code !== 'string')
    )
        throw new WorkspaceError('Invalid compiler result', 422);
    const programs = config.entries.map((entry, i) => ({ ...entry, code: output[i] }));
    return { sdk: config.sdk, programs, schedules: config.schedules };
}
export type Bundle = Awaited<ReturnType<typeof compile>>;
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
    const files = await repo.source(base.files);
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
            JSON.stringify({ ...bundle, configVersion: config.version, commit: base.commit })
        )
    );
    return {
        hash,
        commit: base.commit,
        programs: bundle.programs.map((p) => ({ kind: p.kind, name: p.name })),
        schedules: bundle.schedules
    };
}
