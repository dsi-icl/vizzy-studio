import { expect, test } from 'bun:test';

import { deriveRecovery, nextRing } from '../../../../packages/db/src/recoveryKeys';
import { DraftVault } from '../../src/lib/draftVault';

const day = 86400000;
const scope = 'alice:project:branch';
const metadata = () => ({
    key: 'test-copy',
    scope,
    updated: Date.now(),
    expires: Date.now() + 7 * day
});
function server() {
    const start = Date.now();
    let ring = nextRing(null, start);
    let binding = 'session1';
    let expiry = start + day;
    let denial = 0;
    let locks = 0;
    return {
        client: (owner = scope) =>
            new DraftVault(
                'project',
                owner,
                () => {
                    locks++;
                },
                async () => {
                    if (denial) return new Response(null, { status: denial });
                    const { generation, keys } = deriveRecovery(ring, owner);
                    return new Response(new Uint8Array(Buffer.concat(keys)), {
                        headers: {
                            'x-vizzy-binding': binding,
                            'x-vizzy-expiry': String(expiry),
                            'x-vizzy-generation': String(generation)
                        }
                    });
                }
            ),
        rotate: (days: number) => {
            ring = nextRing(ring, start + days * day);
        },
        deny: (status: number) => {
            denial = status;
        },
        change: () => {
            binding = 'session2';
        },
        expire: () => {
            expiry = start - 1;
        },
        locks: () => locks
    };
}
test('authenticated recovery protects payload, scope and metadata across rotation', async () => {
    const s = server();
    const first = s.client();
    await first.refresh();
    const h = metadata();
    const data = { path: 'private.ts', local: 'private draft' };
    const record = await first.seal(h, data);
    const other = await first.seal(h, data);
    expect(record.iv).not.toEqual(other.iv);
    expect(new TextDecoder().decode(record.ciphertext)).not.toContain(data.local);
    expect(await first.open(record)).toEqual(data);
    for (const patch of [
        { key: 'another' },
        { updated: h.updated - 1 },
        { expires: h.expires - 1 },
        { iv: other.iv },
        { ciphertext: other.ciphertext },
        { generation: 2 }
    ]) {
        await expect(first.open({ ...record, ...patch })).rejects.toThrow();
    }
    for (const scope of ['bob:project:branch', 'alice:project:other', 'alice:other:branch']) {
        const someone = s.client(scope);
        await someone.refresh();
        await expect(someone.open(record)).rejects.toThrow();
        await expect(someone.open({ ...record, scope })).rejects.toThrow();
        someone.close();
    }
    first.close();
    await expect(first.open(record)).rejects.toThrow();
    s.rotate(90);
    const current = s.client();
    await current.refresh();
    expect(current.generation).toBe(2);
    expect(await current.open(record)).toEqual(data);
    const fresh = await current.seal(h, data);
    current.close();
    s.rotate(98);
    const later = s.client();
    await later.refresh();
    await expect(later.open(record)).rejects.toThrow();
    expect(await later.open(fresh)).toEqual(data);
    later.close();
});
test('denial, session replacement and expiry revoke keys and lock the editor', async () => {
    for (const event of ['switch', 'expire', 401, 403, 404] as const) {
        const s = server();
        const client = s.client();
        await client.refresh();
        const row = await client.seal(metadata(), {});
        if (event === 'switch') s.change();
        else if (event === 'expire') s.expire();
        else s.deny(event);
        await expect(client.refresh()).rejects.toThrow();
        expect(s.locks()).toBe(1);
        await expect(client.open(row)).rejects.toThrow();
        await expect(client.seal(metadata(), {})).rejects.toThrow();
    }
});
test('failed key delivery cannot create a plaintext copy, transient outages preserve unlocked keys', async () => {
    const s = server();
    const client = s.client();
    s.deny(503);
    await expect(client.refresh()).rejects.toThrow();
    await expect(client.seal(metadata(), {})).rejects.toThrow();
    s.deny(0);
    await client.refresh();
    s.deny(503);
    await expect(client.refresh()).rejects.toThrow();
    expect(await client.open(await client.seal(metadata(), 'offline'))).toBe('offline');
    client.close();
});
