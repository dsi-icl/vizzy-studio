import { NEW_ACCOUNT_ROLE } from '@repo/db/permissions';
import { createAccessControl } from 'better-auth/plugins';

// Better Auth's account administration for the three account roles (decision 107).
const adminAc = createAccessControl({
    user: [
        'create',
        'list',
        'set-role',
        'ban',
        'impersonate',
        'impersonate-admins',
        'delete',
        'set-password',
        'get',
        'update'
    ],
    session: ['list', 'revoke', 'delete']
});

const adminRole = adminAc.newRole({
    user: [
        'create',
        'list',
        'set-role',
        'ban',
        'impersonate',
        'delete',
        'set-password',
        'get',
        'update'
    ],
    session: ['list', 'revoke', 'delete']
});

const operatorRole = adminAc.newRole({
    user: ['update'],
    session: []
});

const userRole = adminAc.newRole({
    user: [],
    session: []
});

export const accountAdmin = {
    ac: adminAc,
    roles: { admin: adminRole, operator: operatorRole, user: userRole },
    adminRoles: ['admin'],
    /** A new account is a User. */
    defaultRole: NEW_ACCOUNT_ROLE
};
