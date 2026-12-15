/// <reference types="bun" />
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';

import { chromium } from 'playwright';
function u32(value: number) {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(value);
    return b;
}
function chunk(type: string, ...parts: Buffer[]) {
    const bytes = Buffer.concat([Buffer.from(type), ...parts]);
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return Buffer.concat([u32(bytes.length - 4), bytes, u32(~crc >>> 0)]);
}
const control = (id: number, delay: number) =>
    chunk('fcTL', u32(id), u32(1), u32(1), u32(0), u32(0), Buffer.from([0, delay, 0, 100, 0, 0]));
const apng = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', u32(1), u32(1), Buffer.from([8, 6, 0, 0, 0])),
    chunk('acTL', u32(2), u32(0)),
    control(0, 10),
    chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    control(1, 20),
    chunk('fdAT', u32(2), deflateSync(Buffer.from([0, 0, 255, 0, 128]))),
    chunk('IEND')
]);
const gif = Buffer.from(
    '47494638396101000100800000ff000000ff0021ff0b4e45545343415045322e30030100000021f904000a0000002c000000000100010000020244010021f90400140000002c00000000010001000002024c01003b',
    'hex'
);
const browser = await chromium.launch(
    process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {}
);
try {
    const page = await browser.newPage();
    await page.route('http://localhost/**', (r) =>
        r.fulfill({ body: '<html></html>', contentType: 'text/html' })
    );
    await page.goto('http://localhost/');
    const build = await Bun.build({
        entrypoints: [import.meta.dir + '/../src/lib/imageTimeline.ts'],
        target: 'browser'
    });
    const src = await build.outputs[0].text();
    for (const [type, file] of [
        ['image/png', apng],
        ['image/gif', gif]
    ] as const) {
        const result = await page.evaluate(
            async ({ src, type, bytes }) => {
                const module = await import(
                    URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
                );
                const sequence = await module.decodeSequence(
                    new Uint8Array(bytes).buffer,
                    type,
                    new AbortController().signal
                );
                const ctx = document.createElement('canvas').getContext('2d')!;
                const pixels = sequence.frames.map((frame: VideoFrame) => {
                    ctx.clearRect(0, 0, 1, 1);
                    ctx.drawImage(frame, 0, 0);
                    return Array.from(ctx.getImageData(0, 0, 1, 1).data);
                });
                sequence.close();
                return { ends: sequence.ends, pixels };
            },
            { src, type, bytes: Array.from(file) }
        );
        assert.deepEqual(result.ends, [100, 300]);
        assert.deepEqual(result.pixels, [
            [255, 0, 0, 255],
            [0, 255, 0, type === 'image/png' ? 128 : 255]
        ]);
        console.log('PASS', type, result.ends);
    }
} finally {
    await browser.close();
}
