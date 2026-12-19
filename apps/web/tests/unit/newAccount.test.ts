import { expect, test } from 'bun:test';

import { accountAdmin } from '@repo/auth/accountRoles';
import { accountRole, roleName } from '@repo/db/permissions';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { betterAuth } from 'better-auth/minimal';
import { admin } from 'better-auth/plugins';

// Decision 107: a new account, as signing in for the first time makes one, is a User.
test('a new account is a User', async () => {
    const auth = betterAuth({
        secret: 'a-test-secret-that-is-long-enough-to-use',
        baseURL: 'http://localhost',
        database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
        plugins: [admin(accountAdmin)]
    });
    const context = await auth.$context;
    const user = await context.internalAdapter.createUser(
        { email: 'new@example.test', name: 'New Person', emailVerified: true },
        { method: 'email-otp' }
    );
    const role = accountRole((user as { role?: unknown }).role);
    expect(role).toBe('user');
    expect(roleName(role)).toBe('User');
});
