import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { chromium } from 'playwright';
const source = resolve(import.meta.dir, '../../../packages/sdk');
const temp = await mkdtemp(resolve(tmpdir(), 'vizzy-sdk-test-'));
const sdk = resolve(temp, 'node_modules/@dsi-icl/vizzy-sdk');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
    if (process.argv[2]) await copyFile(resolve(process.argv[2]), resolve(temp, 'sdk.tgz'));
    else
        execFileSync(process.execPath, ['pm', 'pack', '--filename', resolve(temp, 'sdk.tgz')], {
            cwd: source
        });
    execFileSync(process.execPath, [resolve(source, 'setup.mjs')], {
        cwd: temp,
        env: { ...process.env, VIZZY_SDK_SOURCE: resolve(temp, 'sdk.tgz') }
    });
    assert.ok(await Bun.file(resolve(temp, '.vizzy-sdk/vite.js')).exists());
    await writeFile(
        resolve(temp, 'package.json'),
        JSON.stringify({ private: true, dependencies: { '@dsi-icl/vizzy-sdk': 'file:./sdk.tgz' } })
    );
    execFileSync(process.execPath, ['install', '--ignore-scripts'], {
        cwd: temp,
        env: { ...process.env, BUN_INSTALL_CACHE_DIR: resolve(temp, 'cache') }
    });
    execFileSync('node', [resolve(import.meta.dir, 'sdk-vite.mjs'), temp], { stdio: 'inherit' });
    const example = resolve(temp, 'example');
    await cp(resolve(sdk, 'example'), example, { recursive: true });
    assert.equal(
        await Bun.file(resolve(example, 'project/screen.tsx')).text(),
        await Bun.file(resolve(source, 'example/project/screen.tsx')).text()
    );
    const bridge = resolve(temp, 'bridge.ts');
    await writeFile(
        bridge,
        'export {vec2} from ' + JSON.stringify(Bun.resolveSync('gl-matrix', import.meta.dir))
    );
    execFileSync(process.execPath, [resolve(sdk, 'vendor.ts'), bridge, example, 'geometry']);
    await mkdir(resolve(example, 'assets'), { recursive: true });
    await writeFile(
        resolve(example, 'assets/fragment.glsl'),
        'precision mediump float; void main(){gl_FragColor=vec4(1.,0.,0.,1.);}'
    );
    await writeFile(resolve(example, 'assets/large.txt'), 'x'.repeat(255999) + '🌐end');
    for (const simulate of [false, true]) {
        const child = Bun.spawn(
            [
                process.execPath,
                'playground.ts',
                simulate
                    ? resolve(import.meta.dir, '../tests/fixtures/pulse/project/screen.tsx')
                    : resolve(example, 'project/screen.tsx'),
                ...(simulate ? ['--simulate'] : [])
            ],
            { cwd: sdk, stdout: 'pipe', stderr: 'inherit' }
        );
        const page = await browser.newPage();
        page.setDefaultTimeout(15000);
        try {
            const text = new TextDecoder().decode((await child.stdout.getReader().read()).value);
            const url = text.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
            assert(url);
            await page.goto(url);
            const screen = page.locator('#wall iframe').first().contentFrame();
            await screen.getByText(simulate ? 'Slide 1' : '42', { exact: true }).waitFor();
            if (simulate) {
                await page
                    .frameLocator('#controller iframe')
                    .getByRole('button', { name: 'Vote' })
                    .click();
                await screen.getByText('1', { exact: true }).waitFor();
                await page.locator('#feeds').fill('{"sample":[1,2]}');
                await page.locator('#replay').click();
                await page.locator('#log').filter({ hasText: 'Replayed sample' }).waitFor();
                const controls = page.frameLocator('#controller iframe');
                await controls.getByRole('button', { name: 'Next stop' }).click();
                await screen.getByText('Slide 2', { exact: true }).waitFor();
                await controls.getByRole('button', { name: 'Previous stop' }).click();
                await screen.getByText('Slide 1', { exact: true }).waitFor();
                await page.locator('#next').click();
                await screen.getByText('Slide 2', { exact: true }).waitFor();
                await page.getByText('Run Summary').click();
                await page.locator('#log').filter({ hasText: 'Summary {"votes":1}' }).waitFor();
                await page.locator('#reload').click();
                await screen.getByText('0', { exact: true }).waitFor();
            }
            if (!simulate) {
                await writeFile(
                    resolve(example, 'project/screen.tsx'),
                    `import {asset} from '@dsi-icl/vizzy-sdk';
import {vec2} from '../vendor/geometry.js';
export default async ()=>{
const large=await asset('assets/large.txt');
if(large.variants.length||large.size!==256006||!Object.isFrozen(large))throw Error('Bad asset metadata');
if(!(await large.text()).endsWith('🌐end'))throw Error('Chunk boundary');
const canvas=document.createElement('canvas');
const gl=canvas.getContext('webgl');
const fragment=gl.createShader(gl.FRAGMENT_SHADER);
gl.shaderSource(fragment,await (await asset('assets/fragment.glsl')).text());
gl.compileShader(fragment);
if(!gl.getShaderParameter(fragment,gl.COMPILE_STATUS))throw Error('shader');
const v=vec2.fromValues(3,4);
gl.clearColor(vec2.length(v)/5,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT);
const pixel=new Uint8Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
return document.createTextNode('Red '+pixel[0]);
}`
                );
                await screen.getByText('Red 255').waitFor();
            }
            await page.selectOption('#layout', '3x2');
            await page.locator('#wall iframe').nth(5).waitFor();
            await page.selectOption('#layout', '2');
            await page.locator('#wall iframe').nth(3).waitFor();
            await page.selectOption('#layout', '16x4');
            await page.locator('#wall iframe:only-child[title="Screen 1"]').waitFor();
            await page.selectOption('#tile', '63');
            await page.locator('#wall iframe:only-child[title="Screen 64"]').waitFor();

            console.log('PASS', simulate ? 'simulation' : 'mocks');
        } catch (e) {
            console.error(
                await page.locator('#log').textContent(),
                await Promise.all(
                    page.frames().map((f) =>
                        f
                            .locator('body')
                            .innerText({ timeout: 500 })
                            .catch(() => '')
                    )
                )
            );
            throw e;
        } finally {
            await page.close();
            child.kill();
            await child.exited;
        }
    }
} finally {
    await browser.close();
    await rm(temp, { recursive: true, force: true });
}
