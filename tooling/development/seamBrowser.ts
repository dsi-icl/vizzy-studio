import assert from 'node:assert/strict';

import { chromium } from 'playwright';

// Only called with the in-memory fixture store in the disposable database test.
export async function checkSeamBrowser(
    files: Map<string, Blob>,
    programs: { kind: string; code: string }[]
) {
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.route('http://localhost/**', (route) =>
            route.fulfill({ body: '<html></html>', contentType: 'text/html' })
        );
        await page.goto('http://localhost/');
        const build = await Bun.build({
            entrypoints: ['apps/web/src/lib/imageTimeline.ts'],
            target: 'browser'
        });
        const src = await build.outputs[0].text();
        const times: number[][] = [];
        for (const ext of ['gif', 'apng']) {
            const file = [...files.entries()].find(([key]) => key.endsWith('.' + ext))?.[1];
            assert(file);
            times.push(
                await page.evaluate(
                    async ({ src, bytes, type }) => {
                        const timeline = await import(
                            URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
                        );
                        const sequence = await timeline.decodeSequence(
                            new Uint8Array(bytes).buffer,
                            type,
                            new AbortController().signal
                        );
                        sequence.close();
                        return sequence.ends;
                    },
                    {
                        src,
                        bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
                        type: ext === 'gif' ? 'image/gif' : 'image/png'
                    }
                )
            );
        }
        assert.deepEqual(
            times[0],
            Array.from({ length: 32 }, (_, i) => (i + 1) * 50)
        );
        assert.deepEqual(times[1], times[0]);
        for (const program of programs) {
            if (!['slide', 'element'].includes(program.kind)) continue;
            await page.goto('http://localhost/');
            await page.addScriptTag({ content: program.code });
            const sample = () =>
                page.evaluate(
                    () =>
                        document.querySelector('canvas')?.toDataURL() ??
                        document.querySelector('div')?.style.background
                );
            const start = await sample();
            assert(start);
            await page.waitForTimeout(120);
            assert.notEqual(await sample(), start);
        }
        assert.deepEqual(errors, []);
        const background = programs.find((p) => p.kind === 'slide');
        assert(background);
        await (await import('./seamPixels')).seamPixels(background.code, files, src);
        console.log(
            'Chromium decoded both 32-frame timelines and rendered both moving SDK programs'
        );
    } finally {
        await browser.close();
    }
}
