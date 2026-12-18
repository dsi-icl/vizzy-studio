import { MongoClient } from 'mongodb';
import { test, expect } from 'playwright/test';

import { actorStorageState, readHarnessManifest } from '../support/harness';
test.use({ storageState: actorStorageState('user_admin') });
test('two gateways share a preview, hot replace a backend and preserve the prior checkpoint on failure', async ({
    page,
    browser
}) => {
    test.skip(
        process.env.TEST_WORKSPACE_RUNNER !== '1' || !process.env.TEST_SECOND_GATEWAY,
        'Disposable two gateway workspace'
    );
    test.setTimeout(85000);
    page.setDefaultTimeout(8000);
    const id = readHarnessManifest().fixtures.toolbarProjectId;
    const base = '/api/projects/' + id + '/workspace/';
    const headers = { 'x-vizzy-workspace': '1' };
    const tree = async () => (await page.request.get(base + 'tree')).json();
    const status = async () => (await page.request.get(base + 'preview-runtime')).json();
    async function put(file: string, text: string) {
        const r = await page.request.put(base + 'files/' + file, {
            headers,
            data: { version: (await tree()).version, text }
        });
        expect(r.ok(), await r.text()).toBe(true);
    }
    const prior = await status();
    if (prior.generation)
        await page.request.post(base + 'preview-runtime', {
            headers,
            data: { action: 'stop', generation: prior.generation }
        });
    const initial = await tree();
    const backend = (label: string) =>
        `export default (state,event)=>{const n=(state.n??0)+event.commands.length;return {n,public:{label:'${label}',price:event.services.Price?.price,n}}}`;
    const app = `import {h,defineElement,subscribe,dispatch,presentation} from '@dsi-icl/vizzy-sdk'
 export default defineElement(()=>{const label=<output/>;subscribe('*',s=>{if(s)label.textContent=s.label+' '+s.price+' '+s.n});return <main>{label}<button onClick={()=>dispatch('vote','same')}>Vote</button><button onClick={async e=>{const b=e.currentTarget;const info=await presentation.snapshot();b.textContent=info.preview?'Studio controls':'Wall controls'}}>Scope</button></main>})`;
    await put(
        'server/services/Price.ts',
        'export default (s,e)=>({public:{price:e.feeds.price?.messages[0]?.data}})'
    );
    await put('server/index.ts', backend('First'));
    await put('project/controller.tsx', app);
    const url = '/quarry/projects/' + id + '/source?file=project/controller.tsx';
    const other = await browser.newPage({
        baseURL: process.env.TEST_SECOND_GATEWAY,
        storageState: actorStorageState('user_admin')
    });
    const iframe = 'iframe[title="controller/Project"]';
    const frame = page.frameLocator(iframe);
    try {
        await page.goto(url);
        await page.getByRole('button', { name: 'Test server code' }).click();
        await expect(page.getByRole('radio', { name: 'Test without external data' })).toBeChecked();
        await page.getByText('Use sample data (optional)').click();
        await page
            .getByLabel('Sample data (JSON)')
            .fill(JSON.stringify({ price: { messages: [{ sequence: 1, data: 42 }], updated: 1 } }));
        await page.getByRole('button', { name: 'Start server test' }).click();
        await expect(frame.locator('output')).toHaveText('First 42 0', { timeout: 18000 });
        await frame.getByText('Scope').click();
        await expect(frame.getByText('Studio controls')).toBeVisible();
        await other.goto(url);
        const second = other.frameLocator(iframe);
        await expect(second.locator('output')).toHaveText('First 42 0', { timeout: 12000 });
        await frame.getByText('Vote').click();
        await second.getByText('Vote').click();
        await expect(second.locator('output')).toHaveText('First 42 1');
        const first = await status();
        if (process.env.TEST_PREVIEW_SPILL === '1')
            expect(first.delegated).toEqual(['wall:@studio']);
        // Force a lease loss only in the disposable two-gateway harness.
        const uri = new URL(process.env.SERVER_DATABASE_URL!);
        if (
            uri.protocol !== 'mongodb:' ||
            !['localhost', '127.0.0.1'].includes(uri.hostname) ||
            !/^\/vizzy_ui_disposable_[a-f0-9]{32}$/.test(uri.pathname)
        )
            throw Error('Expected disposable database');
        const client = await MongoClient.connect(uri.href);
        try {
            const rows = client.db().collection<{
                _id: string;
                epoch: number;
                owner: string;
                until: Date;
                sequence: number;
            }>('workspacePreviewSessions');
            const lost = await rows.findOneAndUpdate(
                { _id: id },
                { $set: { owner: 'departed', until: new Date(0) } }
            );
            expect(lost).toBeTruthy();
            await expect
                .poll(async () => (await rows.findOne({ _id: id }))?.epoch)
                .toBeGreaterThan(lost!.epoch);
            await expect
                .poll(async () => (await status()).sequence)
                .toBeGreaterThan(lost!.sequence);
            await expect(second.locator('output')).toHaveText('First 42 1');
        } finally {
            await client.close();
        }

        async function build(text: string) {
            await put('server/index.ts', text);
            const r = await page.request.post(base + 'draft-build', {
                headers,
                data: { version: (await tree()).version }
            });
            expect(r.ok(), await r.text()).toBe(true);
        }
        await build("export default ()=>{throw Error('invalid state')}");
        await expect.poll(async () => (await status()).error, { timeout: 12000 }).toBeTruthy();
        expect((await status()).active).toEqual(first.active);
        expect((await status()).rejected).toEqual((await status()).requested);
        await expect(frame.locator('output')).toHaveText('First 42 1');
        await build(backend('Second'));
        await expect(second.locator('output')).toHaveText('Second 42 1', { timeout: 18000 });
        await page.getByRole('button', { name: 'Server test running' }).click();
        await page.getByRole('button', { name: 'Reset test data' }).click();
        await expect(frame.locator('output')).toHaveText('Second 42 0', { timeout: 15000 });
        expect((await status()).generation).not.toBe(first.generation);
        await page.getByRole('button', { name: 'Stop server test' }).click();
        await expect.poll(async () => (await status()).mode).toBe('off');
        for (const action of ['live', 'sandbox']) {
            const change = async (action: string, generation?: string) =>
                page.request.post(base + 'preview-runtime', {
                    headers,
                    data: { action, generation }
                });
            expect((await change(action)).ok()).toBe(true);
            await expect.poll(async () => (await status()).active, { timeout: 12000 }).toBeTruthy();
            const next = await status();
            expect(next.waitingFor).toEqual(action === 'live' ? ['Price'] : []);
            expect((await change('stop', first.generation)).status()).toBe(409);
            expect((await change('stop', next.generation)).ok()).toBe(true);
        }
        expect((await tree()).commit).toBe(initial.commit);
    } finally {
        await other.close();
    }
});
