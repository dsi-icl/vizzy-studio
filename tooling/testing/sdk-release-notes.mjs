import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';

const tag = process.argv[2];
const stable = /^sdk-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
assert(stable.test(tag), 'Expected an SDK release tag');
const version = tag.slice(5);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
const source = (ref, path) => git('show', `${ref}:packages/sdk/${path}`);
const pkg = JSON.parse(source(tag, 'package.json'));
assert.equal(pkg.name, '@dsi-icl/vizzy-sdk');
assert.equal(pkg.version, version);
const repo = 'https://github.com/dsi-icl/vizzy-studio';
const previous = git('tag', '--list', 'sdk-v*', '--sort=version:refname')
    .split('\n')
    .filter((t) => stable.test(t) && git('cat-file', '-t', t) === 'tag');
const index = previous.indexOf(tag);
assert(index >= 0, 'Release requires an annotated tag');
const before = previous[index - 1];
const lines = [];
const code = (name) => '`' + name + '`';

// Compare the SDK trees directly. The standalone first release is not an ancestor of Studio.
if (before) {
    const changed = git(
        'diff',
        '--name-only',
        '--no-renames',
        before,
        tag,
        '--',
        'packages/sdk'
    ).split('\n');
    lines.push('## Changes since ' + before.slice(5), '');
    const sections = {
        'Runtime and public types': ['index.js', 'index.d.ts'],
        'Playground and Vite': [
            'vite.js',
            'vite.d.ts',
            'playground.ts',
            'playground.html',
            'preview.js',
            'frame.html',
            'shell.js'
        ],
        Testing: ['testing.js', 'testing.d.ts'],
        'Build and discovery': ['compiler.js', 'discovery.ts', 'build-preview.js', 'vendor.ts'],
        Documentation: ['README.md']
    };
    for (const [name, paths] of Object.entries(sections)) {
        const files = paths.filter((path) => changed.includes('packages/sdk/' + path));
        if (files.length) lines.push('- ' + name + ' (' + files.map(code).join(', ') + ')');
    }
    for (const file of ['index.d.ts', 'testing.d.ts', 'vite.d.ts']) {
        if (!changed.includes('packages/sdk/' + file)) continue;
        const names = (ref) =>
            !git('ls-tree', '--name-only', ref, '--', 'packages/sdk/' + file)
                ? new Set()
                : new Set(
                      Array.from(
                          source(ref, file).matchAll(
                              /^export (?:declare )?(?:function|interface|type|class|const) (\w+)/gm
                          ),
                          (m) => m[1]
                      )
                  );
        const old = names(before),
            current = names(tag);
        for (const [action, set, other] of [
            ['Added', current, old],
            ['Removed', old, current]
        ]) {
            const diff = [...set].filter((name) => !other.has(name));
            if (diff.length)
                lines.push('- ' + action + ' in ' + code(file) + ' — ' + diff.map(code).join(', '));
        }
    }
    if (lines.length === 2) lines.push('SDK packaging and maintenance update.');
    lines.push('', '[Compare release trees](' + repo + '/compare/' + before + '..' + tag + ')');
} else {
    lines.push(
        'The first public release of the Vizzy SDK for programmable presentations.',
        '',
        '- Build elements, slide backgrounds and controllers with TypeScript.',
        '- Preview a tiled wall and two controllers with the Vite plugin.',
        '- Synchronise animation with the wall clock using `onPresentationFrame` and `timelineProgress`.',
        '- Test backend functions, persistent services and tasks with `createSimulation`.'
    );
}
lines.push(
    '',
    '## Install',
    '',
    '```sh',
    'npm install --save-dev --save-exact ' + pkg.name + '@' + version,
    '# or',
    'bun add -d --exact ' + pkg.name + '@' + version,
    '```',
    '',
    'The preview plugin requires Vite in your project and Bun on PATH.',
    '',
    '[SDK guide](' +
        repo +
        '/blob/' +
        tag +
        '/packages/sdk/README.md) · ' +
        '[Public npm package](https://www.npmjs.com/package/' +
        pkg.name +
        '/v/' +
        version +
        ') · ' +
        '[GitHub Packages (authenticated)](' +
        repo +
        '/pkgs/npm/vizzy-sdk) · ' +
        '[npm provenance](https://registry.npmjs.org/-/npm/v1/attestations/@dsi-icl%2fvizzy-sdk@' +
        version +
        ')'
);
console.log(lines.join('\n'));
