// A short-lived Bun compiler. Application code is bundled here and executed only in the browser frames.
import './compiler.js';
import { join } from 'node:path';

import { workspaceFiles } from './preview.js';
const [root, entry, simulate] = process.argv.slice(2);
const files = new Map();
for (const { path, size } of await workspaceFiles(root)) {
    if (!/\.(?:jsx?|tsx?|json)$/.test(path) || (path.startsWith('assets/') && size > 256000))
        continue;
    files.set(path, await Bun.file(join(root, path)).text());
}
const entries = [{ path: entry, kind: 'application' }];
const controller = 'project/controller.tsx';
if (entry !== controller && files.has(controller))
    entries.push({ path: controller, kind: 'controller' });
if (simulate === 'true') {
    const imports = [
        "import {createSimulation} from './__vizzy/testing.js';",
        "import backend from './server/index.ts';"
    ];
    const groups = [];
    for (const group of ['server/functions', 'tasks']) {
        const fields = [];
        for (const path of files.keys()) {
            if (!path.startsWith(group + '/')) continue;
            const match = /^([A-Za-z][A-Za-z0-9_-]*)(?:\/index)?\.tsx?$/.exec(
                path.slice(group.length + 1)
            );
            if (!match) continue;
            const key = 'f' + imports.length;
            imports.push('import ' + key + ' from ' + JSON.stringify('./' + path) + ';');
            fields.push(JSON.stringify(match[1]) + ':' + key);
        }
        groups.push((group === 'tasks' ? 'tasks' : 'functions') + ':{' + fields.join(',') + '}');
    }
    files.set('__vizzy/testing.js', await Bun.file(join(import.meta.dir, 'testing.js')).text());
    files.set('__vizzy/index.js', "export {bindStorage} from '@vizzy/sdk';");
    files.set(
        '__service.js',
        imports.join('\n') +
            '\nexport default ()=>{' +
            `
            const options={backend,${groups.join(',')}};
            const sim=createSimulation(options);
            const port=globalThis.vizzyPort;
            port.onmessage=async({data})=>{
                const {id,op,args}=data;
                try{
                    if(!['tick','task','call'].includes(op))throw Error('Unknown operation');
                    const result=await sim[op](...args);
                    port.postMessage({id,result,state:sim.publicState()});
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
const bundles = {};
entries.forEach(({ path }, i) => {
    bundles[i === 0 ? 'bundle' : path === controller ? 'controller' : 'service'] =
        result.output[i].code;
});
process.stdout.write(JSON.stringify(bundles));
