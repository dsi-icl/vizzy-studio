#!/usr/bin/env bun
// Run in the developer's dependency checkout, outside the Vizzy source tree.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const [entry, workspace, name] = process.argv.slice(2);
if (!entry || !workspace || !name || !/^[-a-zA-Z0-9_]+$/.test(name))
    throw Error('Usage: vizzy-vendor ENTRY WORKSPACE NAME');
const build = await Bun.build({
    entrypoints: [resolve(entry)],
    target: 'browser',
    format: 'esm',
    env: 'disable',
    minify: true,
    splitting: false,
    metafile: true
});
const output = build.outputs[0];
if (
    build.outputs.length !== 1 ||
    output.kind !== 'entry-point' ||
    Object.values(build.metafile!.outputs).some((o) => o.imports.length)
)
    throw Error('Expected one self-contained browser module');
if (output.size > 1500000)
    throw Error('Select fewer exports. A single file must be at most 1500000 bytes.');
const dir = join(resolve(workspace), 'vendor');
await mkdir(dir, { recursive: true });
const file = join(dir, name + '.js');
const text = await output.text();
await writeFile(file, text);
console.log(file, output.size, 'bytes', new Bun.CryptoHasher('sha256').update(text).digest('hex'));
