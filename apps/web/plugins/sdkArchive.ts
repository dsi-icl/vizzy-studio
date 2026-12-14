import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { Plugin } from 'vite';

import { version } from '../../../packages/sdk/package.json';

// Package only the publishable SDK files. A clone must be usable before
// the package is published to an external registry.
export function sdkArchive(): Plugin {
    const fileName = 'sdk/vizzy-sdk-' + version + '.tgz';
    function pack() {
        const folder = mkdtempSync(join(tmpdir(), 'vizzy-sdk-'));
        try {
            const filename = join(folder, 'package.tgz');
            execFileSync('bun', ['pm', 'pack', '--filename', filename], {
                cwd: resolve(import.meta.dirname, '../../../packages/sdk')
            });
            return readFileSync(filename);
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    }
    return {
        name: 'vizzy:package-sdk',
        generateBundle() {
            if (this.environment.name === 'client')
                this.emitFile({ type: 'asset', fileName, source: pack() });
        },
        configureServer(server) {
            server.middlewares.use('/' + fileName, (_req, res) => {
                res.setHeader('Content-Type', 'application/gzip');
                res.end(pack());
            });
        }
    };
}
