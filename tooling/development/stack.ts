import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { MongoClient } from 'mongodb';

import { developmentCollections } from '../../packages/db/src/collections/development.collection';
import { uri } from './catalog';
const choice = '.vizzy-dev/stack';
export function project() {
    const name = existsSync(choice) ? readFileSync(choice, 'utf8').trim() : 'vizzy-dev';
    if (!/^vizzy-dev(?:-[a-f0-9]{12})?$/.test(name)) throw Error('Invalid local stack');
    return name;
}
export function compose(...args: string[]) {
    const result = spawnSync(
        'docker',
        ['compose', '-p', project(), '-f', 'compose.dev.yaml', ...args],
        { stdio: 'inherit', timeout: 240000 }
    );
    if (result.status !== 0) throw Error('Compose failed');
}
if (import.meta.main) {
    const [mode, name] = process.argv.slice(2);
    if (mode === 'stop') compose('down');
    else if (mode === 'status') {
        console.log('Local stack', project());
        compose('ps');
        const client = new MongoClient(uri, { serverSelectionTimeoutMS: 2500 });
        try {
            for (const name of [
                'projects',
                'walls',
                'devices',
                'workspaceHeads',
                'assets'
            ] as const)
                console.log(name, await developmentCollections(client.db())[name].countDocuments());
        } finally {
            await client.close();
        }
    } else if (mode === 'switch') {
        if (name && !/^vizzy-dev(?:-[a-f0-9]{12})?$/.test(name)) throw Error('Invalid local stack');
        if (
            await fetch('http://localhost:3670/', { signal: AbortSignal.timeout(2000) })
                .then(() => true)
                .catch((e) => e.name === 'TimeoutError')
        )
            throw Error('Stop Studio and the worker before switching stacks');
        const prev = project();
        compose('down');
        writeFileSync(choice, name || 'vizzy-dev-' + randomBytes(6).toString('hex'));
        console.log(
            'Volumes retained. To restore, stop local processes and run bun run dev:restore ' +
                prev +
                ' then bun run dev:local'
        );
    } else throw Error('Expected stop, status or switch');
}
