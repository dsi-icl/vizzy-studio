import { test, expect } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { MongoClient } from 'mongodb';

import { verifyDestination } from '../../../packages/db/src/storageDestination';
import { configure, read, parse } from '../src/deployment';
import { resolveStorage, syncStorage } from '../src/storage';
const uri = process.env.VIZZY_TEST_MONGO;
test.skipIf(!uri)('storage import, discovery, destination guard and worker isolation', async () => {
    const url = new URL(uri!);
    url.pathname = '/vizzy_config_' + randomUUID().replaceAll('-', '');
    const client = await MongoClient.connect(url.href);
    const dir = mkdtempSync(tmpdir() + '/vizzy-config-');
    const base =
        'SERVER_DATABASE_URL=' +
        url.href +
        '\nSERVER_CONFIG_ENCRYPTION_KEY=example\nSERVER_AUTH_SECRET=a\nVIZZY_CLUSTER_SECRET=b\nVITE_BASE_URL=http://localhost\n';
    const settings =
        'VIZZY_S3_ENDPOINT=http://127.0.0.1:8333\nVIZZY_S3_BUCKET=fixture\nVIZZY_S3_ACCESS_KEY=sample\nVIZZY_S3_SECRET_KEY=private-example';
    try {
        expect(await resolveStorage(base)).toBe(base);
        configure(dir, '192.0.2.1', base + settings);
        await syncStorage(dir, true);
        expect(
            JSON.stringify(await client.db().collection('config').findOne({ key: 'storage.s3' }))
        ).not.toContain('private-example');
        await expect(syncStorage(dir, true)).rejects.toThrow('already configured');
        await client.db().collection('config').deleteOne({ key: 'storage.destination' });
        await expect(
            verifyDestination(client.db(), 'http://127.0.0.1:8333/other', true, 'example')
        ).rejects.toThrow('mismatch');
        await expect(verifyDestination(client.db(), undefined)).rejects.toThrow('destination');
        const node = parse(await resolveStorage(base));
        expect(node.VIZZY_S3_BUCKET).toBe('fixture');
        await syncStorage(dir);
        expect(read(dir + '/worker.env')).not.toContain('SERVER_CONFIG_ENCRYPTION_KEY');
        await expect(resolveStorage(base + settings.replace('fixture', 'other'))).rejects.toThrow(
            'mismatch'
        );
        await expect(resolveStorage(base.replace('example', 'wrong'))).rejects.toThrow();
    } finally {
        await client.db().dropDatabase();
        await client.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
