// Read just the two legacy access fields. No identities or credentials leave the source.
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
// The fixed role ladder (decision 33), independent of the resolver. Operators run the facility,
// content and execution (decision 7); administrators also manage people, settings and the audit log.
function baseline(row: Account) {
    const result: Permission[] = [];
    // An account with no stored role is an Editor (decision 48).
    const role = row.role || 'user';
    const admin = role === 'admin';
    const staff = admin || role === 'operator';
    // Editors and up; only a Viewer holds no Editor permission.
    if (staff || role === 'user') result.push('projects.edit');
    if (staff || row.trustedPublisher) result.push('project.publish');
    if (staff)
        result.push(
            'signage.manage',
            'project.audit.view',
            'media.public',
            'processing.view',
            'processing.manage',
            'walls.manage',
            'devices.manage',
            'cluster.view'
        );
    if (admin) result.push('audit.view', 'inputs.manage');
    return result.sort();
}
try {
    const rows: Account[] = await source
        .db()
        .collection('user')
        .find<Account>({}, { projection: { _id: 0, role: 1, trustedPublisher: 1 } })
        .toArray();
    const real = rows.length;
    for (const role of ['viewer', 'user', 'operator', 'admin', null])
        for (const trustedPublisher of [false, true]) rows.push({ role, trustedPublisher });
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
    console.log(
        'PASS',
        real,
        'development accounts, 10 fixtures, two migrators and replay. Zero permission differences.'
    );
} finally {
    try {
        await database.dropDatabase();
    } finally {
        await Promise.all([source.close(), target.close()]);
    }
}
