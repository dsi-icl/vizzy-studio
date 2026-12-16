import { expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { activate, configure, read, units, discover, images } from '../src/deployment';

const refs = ['studio', 'image-worker', 'runtime'].map(
    (name) => 'ghcr.io/test/vizzy-' + name + '@sha256:' + '1'.repeat(64)
);
const first = ['1.0.0', ...refs].join('\n');
const next = first.replace('1.0.0', '1.1.0');
test('discovery rejects ambiguous networks and unpinned images', () => {
    const links = ['a', 'b'].map((ifname) => ({
        ifname,
        addr_info: [{ scope: 'global', local: '192.0.2.1' }]
    }));
    expect(() => discover(links)).toThrow();
    expect(discover(links, 'a')).toBe('192.0.2.1');
    expect(() => images(first.replace(/@sha256:.+$/, 'latest'))).toThrow();
});
test('activation restores the previous pair, supports legacy releases and keeps credentials private', async () => {
    const dir = mkdtempSync(tmpdir() + '/vizzy-test-');
    const apply = async (path: string, text?: string) => units(path, text);
    const ensure = () => {};
    try {
        configure(
            dir,
            '192.0.2.5',
            'SERVER_DATABASE_URL=test\nSERVER_AUTH_SECRET=auth\nSERVER_CONFIG_ENCRYPTION_KEY=config\nVIZZY_CLUSTER_SECRET=secret\nVITE_BASE_URL=https://example.org'
        );
        expect(read(dir + '/studio.env')).toContain('VIZZY_STORAGE_CONFIG=local');
        expect(read(dir + '/worker.env')).not.toContain('SECRET');
        expect(statSync(dir + '/studio.env').mode & 0o777).toBe(0o600);
        const unit = dir + '/.config/containers/systemd/vizzy-studio.container';
        const service = dir + '/.config/systemd/user/vizzy-supervisor.service';
        const legacy = first.slice(0, first.lastIndexOf('\n'));
        await activate(dir, legacy, apply, ensure);
        expect(existsSync(service)).toBeFalse();
        await activate(dir, first, apply, ensure);
        expect(read(unit)).toContain('StopTimeout=60');
        expect(read(unit)).toContain('TimeoutStopSec=90');
        expect(read(unit)).toContain('192.0.2.5:43100:43100');
        expect(read(unit)).toContain('/ipc:/run/vizzy:ro');
        expect(read(service)).toContain('/usr/bin/vizzy supervisor ' + refs[2]);
        await assert.rejects(
            activate(
                dir,
                next,
                async (path, text) => {
                    units(path, text);
                    if (text === next) throw Error('unhealthy');
                },
                ensure
            ),
            /unhealthy/
        );
        expect(read(dir + '/active')).toBe(first);
        expect(read(dir + '/previous')).toBe(legacy);
        await activate(dir, next, apply, ensure);
        await activate(dir, read(dir + '/previous'), apply, ensure);
        expect(read(dir + '/active')).toBe(first);
        expect(read(dir + '/previous')).toBe(next);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('setup validates the tile backend before saving either environment', () => {
    const dir = mkdtempSync(tmpdir() + '/vizzy-storage-');
    const base =
        'SERVER_DATABASE_URL=test\nSERVER_AUTH_SECRET=auth\nSERVER_CONFIG_ENCRYPTION_KEY=config\nVIZZY_CLUSTER_SECRET=secret\nVITE_BASE_URL=https://example.org\n';
    try {
        expect(() =>
            configure(dir, '192.0.2.1', base + 'VIZZY_S3_ENDPOINT=http://weed:8333')
        ).toThrow('VIZZY_S3_BUCKET');
        expect(existsSync(dir + '/worker.env')).toBeFalse();
        expect(existsSync(dir + '/studio.env')).toBeFalse();
        configure(
            dir,
            '192.0.2.1',
            base +
                'VIZZY_S3_ENDPOINT=http://weed:8333\nVIZZY_S3_BUCKET=vizzy\nVIZZY_S3_ACCESS_KEY=test\nVIZZY_S3_SECRET_KEY=test'
        );
        expect(read(dir + '/worker.env')).toContain('VIZZY_S3_BUCKET=vizzy');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
