import { expect, test } from 'bun:test';

import { Glob } from 'bun';

// Bun shares module stand-ins across the files of one test run, so a stand-in for
// `~/server/collections` that leaves out an export breaks every later file importing it. Each
// stand-in goes through `collectionsStub`, which gives both exports.
const root = new URL('../../', import.meta.url).pathname;

test('every stand-in for the server collections module has both of its exports', async () => {
    const partial: string[] = [];
    for await (const file of new Glob('{src,tests}/**/*.test.{ts,tsx}').scan(root)) {
        const source = await Bun.file(root + file).text();
        const standIns = source.matchAll(
            /mock\.module\(\s*'[^']*server\/collections',\s*(.{0,40})/gs
        );
        for (const [, after] of standIns)
            if (!/^\(\)\s*=>\s*collectionsStub\(/.test(after ?? '')) partial.push(file);
    }
    expect(partial).toEqual([]);
});
