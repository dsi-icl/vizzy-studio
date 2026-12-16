// Read just the three legacy access fields. No identities or credentials leave the source.
import assert from 'node:assert/strict';

import { MongoClient } from 'mongodb';

import { RolesCollection, assigned } from '../../packages/db/src/collections/roles.collection';
import type { UserDocument } from '../../packages/db/src/documents';
import { effective, type Account, type Permission } from '../../packages/db/src/permissions';

const from = process.env.VIZZY_UPGRADE_SOURCE!;
const to = process.env.VIZZY_TEST_MONGO!;
assert(
    new URL(from).pathname.length > 1 &&
        /^mongodb:\/\/127\.0\.0\.1:\d+\/\?directConnection=true$/.test(to) &&
        new URL(from).host !== new URL(to).host
);
const source = new MongoClient(from),
    target = new MongoClient(to);
const database = target.db('vizzy_roles_' + crypto.randomUUID().replaceAll('-', ''));
const repo = new RolesCollection(database);
// Frozen policy for the pre-RBAC branch, independent of the resolver.
function baseline(row: Account) {
    const result: Permission[] = [];
    const admin = row.role === 'admin';
    const staff = admin || row.role === 'operator';
    if (staff || row.trustedPublisher) result.push('project.publish');
    if (staff || row.canManageSignage) result.push('signage.manage');
    if (staff) result.push('project.audit.view', 'media.public', 'processing.view');
    if (admin)
        result.push(
            'processing.manage',
            'walls.manage',
            'devices.manage',
            'cluster.view',
            'audit.view',
            'inputs.manage'
        );
    return result.sort();
}
try {
    const rows: Account[] = await source
        .db()
        .collection('user')
        .find<Account>(
            {},
            { projection: { _id: 0, role: 1, trustedPublisher: 1, canManageSignage: 1 } }
        )
        .toArray();
    const real = rows.length;
    for (const role of ['user', 'operator', 'admin', null])
        for (const trustedPublisher of [false, true])
            for (const canManageSignage of [false, true])
                rows.push({ role, trustedPublisher, canManageSignage });
    const users = database.collection('user');
    await users.insertMany(
        rows.map((row, i) => ({ ...row, email: 'account' + i + '@example.invalid' }))
    );
    const counts = await Promise.all([repo.migrate(), repo.migrate()]);
    assert.equal(counts[0] + counts[1], rows.length);
    assert.equal(await repo.migrate(), 0);
    const migrated = await database.collection<UserDocument>('user').find().toArray();
    for (const row of migrated) {
        assert.deepEqual(row.roleIds, assigned(row));
        assert.deepEqual(effective(row.roleIds!).sort(), baseline(row));
        assert.deepEqual((await repo.resolve(row)).permissions.sort(), baseline(row));
    }
    const first = migrated.find(
        (u) => u.role === 'user' && !u.trustedPublisher && !u.canManageSignage
    )!;
    const operator = 'fixture-admin@example.invalid';
    const id = await repo.change(operator, 0, {
        kind: 'role',
        name: 'Media team',
        description: '',
        permissions: ['processing.manage'],
        revision: 0
    });
    await repo.change(operator, 1, { kind: 'assign', user: String(first._id), roles: [id] });
    await assert.rejects(
        repo.change(operator, 1, { kind: 'assign', user: String(first._id), roles: [] }),
        /Refresh/
    );
    const before = await repo.resolve(first);
    assert(before.permissions.includes('processing.view'));
    await repo.change(operator, 2, {
        kind: 'role',
        name: 'Media team renamed',
        description: '',
        permissions: ['cluster.view'],
        revision: 1,
        id
    });
    const after = await new RolesCollection(database).resolve(first);
    assert(after.permissions.includes('cluster.view'));
    assert.deepEqual(
        after.permissions.sort(),
        [...new Set([...baseline(first), 'cluster.view'])].sort()
    );
    assert.equal(await repo.migrate(), 0);
    await repo.change(operator, 3, { kind: 'assign', user: String(first._id), roles: [] });
    assert.deepEqual((await repo.resolve(first)).permissions.sort(), baseline(first));
    assert.equal((await repo.snapshot()).events.length, 4);
    console.log(
        'PASS',
        real,
        'development accounts, 16 fixtures, two migrators, replay, role lifecycle and second reader. Zero permission differences.'
    );
} finally {
    try {
        await database.dropDatabase();
    } finally {
        await Promise.all([source.close(), target.close()]);
    }
}
