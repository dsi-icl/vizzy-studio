#!/usr/bin/env bash
# Run at the repository root. Use the same packer as Studio's archive plugin.
set -euo pipefail
root=$PWD
archive="$root/packages/sdk/dist/vizzy-sdk.tgz"
mkdir -p "$(dirname "$archive")"
cmp LICENSE packages/sdk/LICENSE
(
    cd packages/sdk
    bunx --no-install tsc --noEmit
    bun pm pack --filename "$archive"
)
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
cd "$temp"
VIZZY_SDK_SOURCE="$archive" bun --no-env-file "$root/packages/sdk/setup.mjs"
echo '{"name":"sdk-consumer","private":true,"type":"module"}' > package.json
npm install --offline --ignore-scripts --no-fund --no-audit "$archive"
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defineElement, onPresentationFrame, presentationTime } from '@dsi-icl/vizzy-sdk';
import { createSimulation } from '@dsi-icl/vizzy-sdk/testing';
import { vizzy } from '@dsi-icl/vizzy-sdk/vite';
assert.equal(typeof onPresentationFrame, 'function');
assert.equal(presentationTime(1000, 20, 25), 995);
assert.equal(defineElement(() => 42)(), 42);
assert.equal(typeof createSimulation, 'function');
assert.equal(vizzy().name, 'vizzy:playground');
const manifest = JSON.parse(readFileSync('node_modules/@dsi-icl/vizzy-sdk/package.json'));
assert.equal(manifest.name, '@dsi-icl/vizzy-sdk');
assert.equal(manifest.repository.url, 'git+https://github.com/dsi-icl/vizzy-studio.git');
assert.equal(manifest.repository.directory, 'packages/sdk');
assert.equal(manifest.license, 'MIT');
assert.doesNotMatch(JSON.stringify(manifest), /"(catalog:|workspace:)/);
JS
test -x node_modules/.bin/vizzy-playground
test -x node_modules/.bin/vizzy-vendor
echo 'PASS standalone npm installation, SDK exports, binaries and offline pins'
