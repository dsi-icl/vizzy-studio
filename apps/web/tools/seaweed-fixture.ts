// Run by seaweed-smoke under Node, the same runtime as the image queue.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

import { objectStore } from '../src/lib/assetStorage';
import { publishTiles } from '../src/lib/jobs/publishTiles';

const archive = process.argv[2];
const layers = [await readFile('even.webp'), await readFile('odd.webp')];
const db = new DatabaseSync(archive);
try {
    db.exec(
        'CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB); BEGIN;'
    );
    const insert = db.prepare('INSERT INTO tiles VALUES (5,?,?,?)');
    for (let n = 0; n < 768; n++) {
        const y = Math.floor(n / 32);
        insert.run(n % 32, 31 - y, layers[y % 2]);
    }
    db.exec('COMMIT');
} finally {
    db.close();
}
const store = objectStore()!;
await store.file('assets/node.webp', 'even.webp');
assert.equal(await publishTiles(store, archive, 'wall', AbortSignal.timeout(120000)), 768);
