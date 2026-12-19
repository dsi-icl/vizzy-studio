import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import sharp from 'sharp';

import { assetKey, tileKey } from '../../apps/web/src/lib/assetStorage';
import type { ImageDeepZoomAsset } from '../../packages/db/src/schema';

export type Sample = {
    name: string;
    url: string;
    bytes: Buffer;
    mimeType: string;
    sizes?: number[];
    previewUrl?: string;
    deepZoom?: ImageDeepZoomAsset;
};
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');

// Identical moving diagonals in both decoders. Each frame crosses both panel joins.
async function animations() {
    const width = 320,
        height = 180;
    const frames = Array.from({ length: 32 }, (_, i) => {
        const frame = Buffer.alloc(width * height * 3);
        for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
                const phase = (x + y + i * 4) % 128;
                frame.writeUIntBE(
                    phase < 8 ? 0xffcb68 : phase < 24 ? 0x43e6d2 : 0x09182b,
                    (y * width + x) * 3,
                    3
                );
            }
        return frame;
    });
    const gif = await sharp(Buffer.concat(frames), {
        raw: { width, height: height * frames.length, pageHeight: height, channels: 3 }
    })
        .gif({ delay: frames.map(() => 50), loop: 0 })
        .toBuffer();
    // PNG animation uses the same RGB rows, with filter byte 0 at each row start.
    const u32 = (n: number) => {
        const b = Buffer.alloc(4);
        b.writeUInt32BE(n);
        return b;
    };
    const chunk = (type: string, ...parts: Buffer[]) => {
        const data = Buffer.concat([Buffer.from(type), ...parts]);
        return Buffer.concat([u32(data.length - 4), data, u32(crc32(data))]);
    };
    const size = [u32(width), u32(height)];
    const apng = Buffer.concat([
        Buffer.from('89504e470d0a1a0a', 'hex'),
        chunk('IHDR', ...size, Buffer.from([8, 2, 0, 0, 0])),
        chunk('acTL', u32(frames.length), u32(0)),
        ...frames.flatMap((frame, i) => {
            const rows = Buffer.alloc(frame.length + height);
            for (let y = 0; y < height; y++)
                frame.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
            const data = deflateSync(rows);
            return [
                chunk(
                    'fcTL',
                    u32(i ? 2 * i - 1 : 0),
                    ...size,
                    u32(0),
                    u32(0),
                    Buffer.from([0, 1, 0, 20, 0, 0])
                ),
                i ? chunk('fdAT', u32(i * 2), data) : chunk('IDAT', data)
            ];
        }),
        chunk('IEND')
    ]);
    return { gif, apng };
}

export async function seamMedia() {
    const samples: Sample[] = [];
    const objects = new Map<string, Buffer>();
    function add(name: string, mimeType: string, bytes: Buffer): Sample {
        const url = 'dev-seam-' + hash(bytes) + name.slice(name.lastIndexOf('.'));
        const sample = { name, mimeType, bytes, url };
        samples.push(sample);
        return sample;
    }
    const { gif, apng } = await animations();
    add('Sweep.gif', 'image/gif', gif);
    add('Sweep.apng', 'image/apng', apng);
    add('Wave.webm', 'video/webm', readFileSync('tooling/development/media/wave.webm'));
    add(
        'Inter.woff2',
        'font/woff2',
        readFileSync(
            join(
                dirname(require.resolve('@fontsource-variable/inter/package.json')),
                'files/inter-latin-wght-normal.woff2'
            )
        )
    );
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1152">
 <defs><pattern id="grid" width="64" height="64" patternUnits="userSpaceOnUse"><path d="M0 64V0H64" fill="none" stroke="#467997" stroke-width="3"/></pattern></defs>
 <rect width="100%" height="100%" fill="#081426"/><rect width="100%" height="100%" fill="url(#grid)"/>
 <g fill="none" stroke="#58e5cb">${Array.from({ length: 34 }, (_, i) => '<circle cx="1024" cy="576" r="' + (i * 32 + 16) + '" stroke-width="' + (i % 4 === 0 ? 5 : 1) + '"/>').join('')}</g>
 <path d="M0 0L2048 1152M0 1152L2048 0" stroke="#ffa84a" stroke-width="7"/></svg>`);
    add('Target.svg', 'image/svg+xml', svg);
    const still = add(
        'Target.png',
        'image/png',
        await sharp(svg).png({ palette: true }).toBuffer()
    );
    still.sizes = [320, 640, 1280];
    for (const width of still.sizes)
        objects.set(
            assetKey(still.url.replace('.png', '_' + width + '.webp')),
            await sharp(still.bytes).resize(width).webp().toBuffer()
        );
    const large = add(
        'Detail.jpg',
        'image/jpeg',
        await sharp(svg).jpeg({ quality: 92 }).toBuffer()
    );
    const sourceId = 'seam-v1-' + hash(large.bytes);
    large.previewUrl = sourceId + '.webp';
    objects.set(assetKey(large.previewUrl), await sharp(large.bytes).resize(512).webp().toBuffer());
    const tileSize = 512,
        maxZoom = 2;
    large.deepZoom = {
        status: 'ready',
        schemaVersion: 1,
        width: 2048,
        height: 1152,
        tiles: { sourceId, tileSize, maxZoom, format: 'webp' }
    };
    for (let z = 0; z <= maxZoom; z++) {
        const width = tileSize * 2 ** z,
            height = (width * 9) / 16;
        const level = await sharp(large.bytes)
            .resize(width, height)
            .extend({ bottom: (tileSize - (height % tileSize)) % tileSize, background: '#081426' })
            .png()
            .toBuffer();
        for (let x = 0; x < width / tileSize; x++)
            for (let y = 0; y < height / tileSize; y++)
                objects.set(
                    tileKey({ sourceId, x, y, z }),
                    await sharp(level)
                        .extract({
                            left: x * tileSize,
                            top: y * tileSize,
                            width: tileSize,
                            height: tileSize
                        })
                        .webp()
                        .toBuffer()
                );
    }
    return { samples, objects };
}
