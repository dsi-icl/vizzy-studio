import { test, expect } from 'bun:test';

import { MongoClient } from 'mongodb';

import { RolesCollection } from './roles.collection';

const uri = process.env.VIZZY_TEST_MONGO;
// Decision 107: User replaces Editor and the platform Viewer is gone.
test.skipIf(!uri)('the migration stores every retired role as User, once', async () => {
    const client = await MongoClient.connect(uri!);
    const db = client.db('roles_test_' + crypto.randomUUID().replaceAll('-', ''));
    try {
        const users = db.collection('user');
        await users.insertMany([
            { email: 'viewer@example.test', role: 'viewer' },
            { email: 'editor@example.test', role: 'editor', trustedPublisher: true },
            {
                email: 'resolved@example.test',
                role: 'viewer',
                roleIds: ['viewer'],
                permissionsVersion: 1
            },
            { email: 'operator@example.test', role: 'operator' },
            { email: 'unknown@example.test', role: 'superuser' }
        ]);
        const roles = new RolesCollection(db);
        const before = await roles.revision();
        await roles.migrate();
        const stored = Object.fromEntries((await users.find().toArray()).map((u) => [u.email, u]));
        expect(stored['viewer@example.test']!.role).toBe('user');
        expect(stored['editor@example.test']!.role).toBe('user');
        expect(stored['editor@example.test']!.roleIds).toEqual(['user', 'publisher']);
        expect(stored['resolved@example.test']!.role).toBe('user');
        expect(stored['resolved@example.test']!.roleIds).toEqual(['user']);
        expect(stored['operator@example.test']!.role).toBe('operator');
        // An unknown role is not promoted: it stays as stored, and grants nothing.
        expect(stored['unknown@example.test']!.role).toBe('superuser');
        expect(stored['unknown@example.test']!.roleIds).toEqual([]);
        expect(await roles.revision()).toBeGreaterThan(before);
        expect(await users.countDocuments({ role: { $in: ['viewer', 'editor'] } })).toBe(0);
        expect(await roles.migrate()).toBe(0);
        const resolved = await roles.resolve({ email: 'unknown@example.test' });
        expect(resolved.role).toBeNull();
        expect(resolved.permissions).toEqual([]);
    } finally {
        await db.dropDatabase();
        await client.close();
    }
});
