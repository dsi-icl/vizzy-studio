import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import QRCode from 'qrcode';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

import { QR_INK, qrOptions } from './qrCode';

// The design tokens as the browser gets them: `:root` is light, `.dark` overrides it.
const css = readFileSync(
    fileURLToPath(new URL('../../../../packages/ui/styles/base.css', import.meta.url)),
    'utf8'
);
const block = (selector: string) => {
    const start = css.indexOf(`\n${selector} {`);
    return css.slice(start, css.indexOf('\n}', start));
};
const tokens = (dark: boolean) => {
    const values = new Map<string, string>();
    for (const part of dark ? [block(':root'), block('.dark')] : [block(':root')])
        for (const [, name, value] of part.matchAll(/(--[\w-]+):\s*([^;]+);/g))
            values.set(name!, value!.trim());
    return values;
};

/** `#rgb`, `#rrggbb`, `#rrggbbaa` or `rgba(r, g, b, a)` as straight RGBA bytes. */
function rgba(value: string): [number, number, number, number] {
    const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
    if (hex)
        return [
            ...(hex[1]!.match(/../g)!.map((v) => parseInt(v, 16)) as [number, number, number]),
            hex[2] ? parseInt(hex[2], 16) : 255
        ];
    const fn = /^rgba?\(([^)]+)\)$/.exec(value);
    if (!fn) throw Error(`Not a literal colour: ${value}`);
    const [r, g, b, a = '1'] = fn[1]!.split(',').map((v) => v.trim());
    return [Number(r), Number(g), Number(b), Math.round(Number(a) * 255)];
}
const literal = (value: string) =>
    `#${rgba(value)
        .map((v) => v.toString(16).padStart(2, '0'))
        .join('')}`;

beforeAll(async () => {
    const wasm = readFileSync(
        fileURLToPath(import.meta.resolve('zxing-wasm/reader/zxing_reader.wasm'))
    );
    await prepareZXingModule({
        overrides: {
            wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength)
        },
        fireImmediately: true
    });
});

/**
 * Draws `value` as `qrOptions` does (ink modules, transparent light modules, no margin) and lays
 * it over `background`, because muted ink on a transparent code only reads against the page.
 */
function composite(value: string, ink: string, background: string) {
    const options = qrOptions(literal(ink));
    const { modules } = QRCode.create(value, {
        errorCorrectionLevel: options.errorCorrectionLevel
    });
    const scale = Math.floor(options.width! / modules.size);
    const width = modules.size * scale;
    const [ir, ig, ib, ia] = rgba(options.color!.dark!);
    const [lr, lg, lb, la] = rgba(options.color!.light!);
    const [br, bg, bb] = rgba(background);
    const data = new Uint8ClampedArray(width * width * 4);
    for (let y = 0; y < width; y++)
        for (let x = 0; x < width; x++) {
            const dark = modules.get(Math.floor(y / scale), Math.floor(x / scale));
            const [r, g, b, a] = dark ? [ir, ig, ib, ia] : [lr, lg, lb, la];
            const i = (y * width + x) * 4;
            data[i] = (r * a + br * (255 - a)) / 255;
            data[i + 1] = (g * a + bg * (255 - a)) / 255;
            data[i + 2] = (b * a + bb * (255 - a)) / 255;
            data[i + 3] = 255;
        }
    return { data, width, height: width, colorSpace: 'srgb' } as ImageData;
}

// Each place a QR code is drawn: the background token behind it, and whether the place is always
// dark (the wall stage), so its tokens come from `.dark` whatever the theme.
const places: [string, string, boolean][] = [
    ['upload dialog', '--raised', false],
    ['Gallery and controller enrolment', '--bg', false],
    ['wall enrolment', '--stage', true]
];
const payload = JSON.stringify({ did: 'a1b2c3d4e5f6a7b8', sig: 'x'.repeat(88) });

describe('QR codes in muted ink read against their page (decision 96)', () => {
    test('draw with a transparent background and no margin', () => {
        expect(qrOptions('#a1a1a1ff')).toMatchObject({
            margin: 0,
            color: { dark: '#a1a1a1ff', light: '#00000000' }
        });
    });
    for (const dark of [false, true])
        for (const [place, background, alwaysDark] of places)
            test(`${place}, ${dark ? 'dark' : 'light'}`, async () => {
                const values = tokens(dark || alwaysDark);
                const image = composite(payload, values.get(QR_INK)!, values.get(background)!);
                const [found] = await readBarcodes(image, { formats: ['QRCode'] });
                expect(found?.text).toBe(payload);
            });
});
