// Application permissions only. Better Auth retains account and session administration.
export const catalogue = {
    'projects.edit': 'Create projects, edit slides and source, show drafts and build signage loops',
    'project.publish': 'Publish editable projects',
    'project.audit.view': 'View project audits',
    'signage.manage': 'Manage every signage loop and where it plays',
    'media.public': 'Manage public assets',
    'processing.view': 'View processing jobs',
    'processing.manage': 'Retry jobs and reprocess media',
    'walls.manage': 'Manage walls',
    'devices.manage': 'Manage devices',
    'cluster.view': 'View cluster statistics',
    'audit.view': 'View the installation audit log',
    'inputs.manage': 'Approve project inputs'
} as const;
export type Permission = keyof typeof catalogue;
export const permissions = Object.keys(catalogue) as Permission[];
/**
 * The account roles (decision 107), lowest first: User, Operator, Administrator. Public is anyone
 * not signed in and holds no account. What someone may do inside a project comes from their
 * project role (owner, editor, viewer). New accounts start as Users, Better Auth's default role,
 * and an account with no stored role is a User too (decision 48).
 */
export const ACCOUNT_ROLES = ['user', 'operator', 'admin'] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];
/** The role a new account is given. */
export const NEW_ACCOUNT_ROLE: AccountRole = 'user';
export function isAccountRole(role: unknown): role is AccountRole {
    return (ACCOUNT_ROLES as readonly unknown[]).includes(role);
}
/**
 * The account's role. An account with no stored role is a User, as it always was. A stored role
 * that is not one of the three fails closed: it is no role, and grants no capability.
 */
export function accountRole(role: unknown): AccountRole | null {
    if (role === null || role === undefined || role === '') return NEW_ACCOUNT_ROLE;
    return isAccountRole(role) ? role : null;
}
/** How People and the account menu name a role, or an unknown stored one. */
export function roleName(role: AccountRole | null) {
    return role ? builtins[role].name : 'No role';
}
export const builtins = {
    admin: { name: 'Administrator', permissions },
    operator: {
        name: 'Operator',
        permissions: [
            'projects.edit',
            'project.publish',
            'project.audit.view',
            'signage.manage',
            'media.public',
            'processing.view',
            'processing.manage',
            'walls.manage',
            'devices.manage',
            'cluster.view'
        ]
    },
    user: { name: 'User', permissions: ['projects.edit'] },
    publisher: { name: 'Publisher', permissions: ['project.publish'] }
} satisfies Record<string, { name: string; permissions: Permission[] }>;
export type Account = {
    role?: string | null;
    trustedPublisher?: boolean | null;
    permissions?: readonly Permission[];
};
/** The built-in roles an account holds. An unknown stored role holds none, not even a grant. */
export function accountRoles(user: Account): string[] {
    const role = accountRole(user.role);
    if (!role) return [];
    return [role, ...(user.trustedPublisher === true ? ['publisher'] : [])];
}
export function effective(ids: readonly string[]) {
    const values = new Set<Permission>();
    for (const id of ids) {
        const list = Object.hasOwn(builtins, id)
            ? builtins[id as keyof typeof builtins].permissions
            : [];
        for (const key of list) if (Object.hasOwn(catalogue, key)) values.add(key);
    }
    if (values.has('processing.manage')) values.add('processing.view');
    return permissions.filter((p) => values.has(p));
}
export function hasPermission(user: Account | null | undefined, key: Permission) {
    if (!user) return false;
    return (user.permissions ?? effective(accountRoles(user))).includes(key);
}
