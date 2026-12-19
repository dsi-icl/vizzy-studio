// A short-lived Bun compiler. Application code is bundled here and executed only in the browser frames.
import './compiler.js';
import { join } from 'node:path';

import { discover, entryId } from './discovery.ts';
import { workspaceFiles } from './preview.js';
const [root, entry, simulate] = process.argv.slice(2);
const files = new Map();
for (const { path, size } of await workspaceFiles(root)) {
    if (!/\.(?:jsx?|tsx?|json)$/.test(path) || (path.startsWith('assets/') && size > 256000))
        continue;
    files.set(path, await Bun.file(join(root, path)).text());
}
const all = discover(
    [...files.keys()],
    new Map([...files].map(([path, text]) => [path, entryId(text)]))
);
const entries = all.filter((e) =>
    ['application', 'element', 'slide', 'controller'].includes(e.kind)
);
const ids = entries.map((e) => e.kind + '/' + e.name);
if (new Set(all.map((e) => e.kind + '/' + e.name)).size !== all.length)
    throw Error('Duplicate workspace entry');
const backend = all.some((e) => e.kind === 'backend');
const simulation =
    simulate === 'true' ||
    (simulate !== 'false' &&
        all.some((e) => ['backend', 'service', 'task', 'function'].includes(e.kind)));
if (simulation) {
    const imports = [
        "import {createSimulation} from './__vizzy/testing.js';",
        backend ? "import backend from './server/index.ts';" : 'const backend=state=>state;'
    ];
    const groups = [];
    for (const kind of ['function', 'service', 'task']) {
        const fields = [];
        for (const item of all.filter((e) => e.kind === kind)) {
            const key = 'f' + imports.length;
            imports.push('import ' + key + ' from ' + JSON.stringify('./' + item.path) + ';');
            fields.push(JSON.stringify(item.name) + ':' + key);
        }
        groups.push(kind + 's:{' + fields.join(',') + '}');
    }
    files.set('__vizzy/testing.js', await Bun.file(join(import.meta.dir, 'testing.js')).text());
    files.set('__vizzy/index.js', "export {bindStorage} from '@dsi-icl/vizzy-sdk';");
    files.set(
        '__service.js',
        imports.join('\n') +
            '\nexport default ()=>{' +
            `
            const options={backend,${groups.join(',')}};
            const port=globalThis.vizzyPort;
            port.onmessage=async({data})=>{
                const {id,op,args,checkpoint,wall}=data;
                try{
                    const sim=createSimulation({...options,wall,checkpoint});
                    if(!['tick','task','call'].includes(op))throw Error('Unknown operation');
                    const result=await sim[op](...args);
                    port.postMessage({id,result,checkpoint:sim.checkpoint()});
                }catch(e){
                    port.postMessage({id,error:String(e)});
                }
            };
            port.postMessage({ready:true,tasks:Object.keys(options.tasks)});
        }`
    );
    entries.push({ path: '__service.js', kind: 'application' });
}
const result = await globalThis.invoke({
    sources: [...files],
    entries,
    sdk: await Bun.file(join(import.meta.dir, 'index.js')).text()
});
if (result.error) throw Error(result.error);
const programs = Object.fromEntries(ids.map((id, i) => [id, result.output[i].code]));
const selected =
    ids[entries.findIndex((e) => e.path === entry)] ??
    ids.find((id) => !id.startsWith('controller/')) ??
    ids[0];
if (!selected) throw Error('Create a project screen, slide, element or controller to preview');
process.stdout.write(
    JSON.stringify({
        catalog: { ids, selected, simulate: simulation, backend },
        programs,
        service: simulation ? result.output.at(-1).code : null
    })
);
