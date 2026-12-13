// Build for Node 26 (node:sqlite). Dry run unless --apply is explicitly supplied.
import { createHash } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { assetKey, objectStore } from '../src/lib/assetStorage';
import { publishTiles } from '../src/lib/jobs/publishTiles';

const { values } = parseArgs({
    options: { assets: { type: 'string' }, tiles: { type: 'string' }, apply: { type: 'boolean' } }
});
if (!values.assets && !values.tiles)
    throw Error('Supply --assets <asset directory> and/or --tiles <image-tiles directory>');
const store = objectStore();
if (!store) throw Error('Set the VIZZY_S3 settings for the destination bucket');
let existing = 0,
    missing = 0,
    bytes = 0;
async function digest(body: ReadableStream<Uint8Array>) {
    const hash = createHash('sha256');
    for await (const part of body) hash.update(part);
    return hash.digest('hex');
}

async function copy(key: string, source: Blob) {
    const size = await store!.size(key);
    if (size === null) {
        missing++;
        bytes += source.size;
        if (!values.apply) return;
        await store!.put(key, source, undefined, true);
    } else {
        if (size !== source.size) throw Error('Size conflict for ' + key);
        existing++;
    }
    const expected = await digest(source.stream());
    const remote = await store!.read(key);
    if ((await digest(remote.body!)) !== expected) throw Error('Content conflict for ' + key);
}

if (values.assets) {
    for (const entry of await readdir(values.assets, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        await copy(assetKey(entry.name), await openAsBlob(join(values.assets, entry.name)));
    }
}
if (values.tiles) {
    for (const entry of await readdir(values.tiles, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.mbtiles')) continue;
        const id = entry.name.slice(0, -8);
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id))
            throw Error('Unrecognized image source ' + entry.name);
        await publishTiles(
            store,
            join(values.tiles, entry.name),
            id,
            new AbortController().signal,
            copy
        );
    }
}
console.log({
    verifiedExisting: existing,
    [values.apply ? 'copiedAndVerified' : 'wouldCopy']: missing,
    bytes
});
