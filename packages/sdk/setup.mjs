// Standalone Bun installer. Copy this file with the version pins into a consuming project.
import { mkdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';

const version = '0.8.0';
const revision = 'sdk-v' + version;
const files = [
    'build-preview.js',
    'compiler.js',
    'discovery.ts',
    'example/project/screen.tsx',
    'frame.html',
    'index.d.ts',
    'index.js',
    'playground.html',
    'playground.ts',
    'preview.js',
    'shell.js',
    'testing.d.ts',
    'testing.js',
    'vendor.ts',
    'vite.d.ts',
    'vite.js'
];
const folder = '.vizzy-sdk';
const source = Bun.env.VIZZY_SDK_SOURCE;
const hash = (value) => new Bun.CryptoHasher('sha256').update(JSON.stringify(value)).digest('hex');
async function download(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error('SDK download failed (' + response.status + ')');
    return response;
}
async function reader() {
    if (!source)
        return async (path) =>
            (
                await download(
                    'https://raw.githubusercontent.com/dsi-icl/vizzy-studio/' +
                        revision +
                        '/packages/sdk/' +
                        path
                )
            ).text();
    const bytes = /^https?:/.test(source)
        ? await (
              await download(new URL('/sdk/vizzy-sdk-' + version + '.tgz', source))
          ).arrayBuffer()
        : await Bun.file(source).arrayBuffer();
    const archive = await new Bun.Archive(bytes).files();
    return (path) => archive.get('package/' + path).text();
}
async function checked(read) {
    const { name, version, type, bin, exports } = JSON.parse(await read('package.json'));
    const manifest = { name, version, type, bin, exports };
    if (hash(manifest) !== '1d1c105bd928bb82a6d358eba552ac8cd467110d9851b5089609b03b524a31bd')
        throw Error('Unexpected SDK package definition');
    const entries = await Promise.all(
        files.map(async (path) => [path, (await read(path)).replaceAll('\r\n', '\n')])
    );
    if (hash(entries) !== 'deedee272f69ccd8cbeb099caf4a99faac167f08b5e7f984fd7d89af6cbc9b6c')
        throw Error('SDK content differs from the pinned build');
    return [...entries, ['package.json', JSON.stringify(manifest, null, 2)]];
}
const cached =
    !source && (await checked((path) => Bun.file(join(folder, path)).text()).catch(() => null));
if (!cached) {
    const entries = await checked(await reader());
    await mkdir(join(folder, 'example/project'), { recursive: true });
    for (const [path, text] of entries) await Bun.write(join(folder, path), text);
    for (const bin of ['playground.ts', 'vendor.ts']) await chmod(join(folder, bin), 0o755);
}
console.log('Verified @dsi-icl/vizzy-sdk ' + version);
