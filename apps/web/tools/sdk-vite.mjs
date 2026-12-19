// Run against the installed tarball under Node, like a consumer's Vite dev server.
import assert from 'node:assert/strict';
import { cp, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { chromium } from 'playwright';
import { createServer } from 'vite';
const root = process.argv[2];
const workspace = resolve(root, 'presentation');
await cp(resolve(import.meta.dirname, '../tests/fixtures/pulse'), workspace, { recursive: true });
const map = resolve(workspace, 'slides/Map');
await mkdir(map, { recursive: true });
await writeFile(
    resolve(map, 'screen.tsx'),
    `import {h,dispatch,publicState} from '@dsi-icl/vizzy-sdk';
export default ({col,row})=>{
 const label=<p></p>;
 setInterval(async()=>{label.textContent=col+','+row+' '+(await publicState()).votes},200);
 return <div>{label}<button onClick={()=>dispatch('fromScreen')}>Screen vote</button></div>;
};`
);
await writeFile(
    resolve(map, 'controller.tsx'),
    `import {h,dispatch} from '@vizzy/sdk';
export default ()=> <button onClick={()=>dispatch('vote','same')}>Map vote</button>`
);
await writeFile(
    resolve(workspace, 'slides/Default.tsx'),
    'export default ()=>document.createElement("div")'
);
const backend = resolve(workspace, 'server/index.ts');
await writeFile(
    backend,
    (await readFile(backend, 'utf8')).replace(
        "command.input === 'vote'",
        "(command.input==='vote' && (command.entry==='controller/Project'||command.entry==='controller/Map')) || (command.input==='fromScreen' && command.entry==='slide/Map')"
    )
);
await writeFile(resolve(root, 'index.html'), '<h1>Existing application</h1>');
await writeFile(
    resolve(root, 'vite.config.mjs'),
    `
import { vizzy } from '@dsi-icl/vizzy-sdk/vite';
export default {plugins:[vizzy({root:'presentation',shell:true})]};
`
);
const server = await createServer({
    root,
    base: '/studio/',
    server: { host: '127.0.0.1', port: 0 },
    optimizeDeps: { noDiscovery: true }
});
try {
    await server.listen();
    const url = server.resolvedUrls.local[0];
    assert.match(await (await fetch(url)).text(), /Vizzy playground/);
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        await page.goto(url + '__vizzy');
        assert.equal(page.url(), url + '__vizzy/');
        const screen = page.locator('#wall iframe').first().contentFrame();
        await screen.getByText('Slide 1', { exact: true }).waitFor();
        await page.selectOption('#controllers', '2');
        const phones = page.locator('#controller iframe');
        await phones.nth(1).contentFrame().getByRole('button', { name: 'Vote' }).click();
        await phones.first().contentFrame().getByRole('button', { name: 'Vote' }).click();
        await screen.getByText('2', { exact: true }).waitFor();
        const display = await browser.newPage();
        const phone = await browser.newPage();
        await display.goto(url + 'wall/?w=demo&c=2&r=1&columns=3&rows=2&entry=slide/Map');
        await phone.goto(url + 'index.html');
        await phone.setContent(
            '<iframe title="Gallery" src="' + url + 'controller?w=demo&l=gallery&_r=1"></iframe>'
        );
        const panel = display.frameLocator('#view iframe');
        await panel.getByText('2,1 0').waitFor();
        const vote = phone
            .frameLocator('iframe[title=Gallery]')
            .frameLocator('#view iframe')
            .getByRole('button', { name: 'Map vote' });
        await vote.click();
        await vote.click();
        await panel.getByText('2,1 1').waitFor();
        await phone.goto(url + 'controller/?w=demo&l=gallery&entry=slide/Default');
        await phone.frameLocator('#view iframe').getByRole('button', { name: 'Vote' }).click();
        await panel.getByText('2,1 2').waitFor();
        await panel.getByRole('button', { name: 'Screen vote' }).click();
        await panel.getByText('2,1 3').waitFor();
        const snapshot = await (await fetch(url + '__vizzy/session?w=demo')).json();
        assert.equal(JSON.parse(snapshot.receipts[0].key)[0], 'controller/Map');
        await screen.getByText('2', { exact: true }).waitFor();
        await phone.close();
        await display.close();
        console.log(
            'PASS standalone routes, isolated walls, slide controller, fallback and keyed delivery'
        );
        const path = resolve(workspace, 'project/screen.tsx');
        const original = await readFile(path, 'utf8');
        // Save each edit atomically, as editors do. An in-place write is a truncate and a write;
        // on a loaded Linux runner inotify reports them apart, and the watcher's 50 ms change
        // throttle can drop the second after the first was compiled from the empty file.
        const save = async (text) => {
            const next = root + '.edit';
            await writeFile(next, text);
            await rename(next, path);
        };
        await save("import 'node:fs';\n" + original);
        await page
            .locator('#log')
            .filter({ hasText: 'Use relative imports or @dsi-icl/vizzy-sdk' })
            .waitFor();
        const fixed = original.replace('votes{report}', 'reloaded{report}');
        assert.notEqual(fixed, original);
        await save(fixed);
        await screen.getByText('reloaded', { exact: false }).waitFor();
        await screen.getByText('0', { exact: true }).waitFor();
        assert.equal(await page.locator('#controller iframe').count(), 2);
        console.log('PASS Vite host, base path, two controllers, compiler parity and hot reload');
    } finally {
        await browser.close();
    }
} finally {
    await server.close();
}
