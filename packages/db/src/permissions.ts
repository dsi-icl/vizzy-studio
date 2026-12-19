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
 * The account roles of the fixed ladder (decision 33), lowest first: Viewer, Editor (`user`),
 * Operator, Administrator. New accounts start as Editors, Better Auth's default role, and an
 * account with no stored role is an Editor too (decision 48).
 */
export const ACCOUNT_ROLES = ['viewer', 'user', 'operator', 'admin'] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];
export function isAccountRole(role: unknown): role is AccountRole {
    return (ACCOUNT_ROLES as readonly unknown[]).includes(role);
}
/**
 * The account's rung. An account with no stored role is an Editor (`user`), as it always was. A
 * stored role that is not on the ladder grants nothing: it reads as Viewer, whose built-in role
 * holds no permission, so every page and the People list still render and an administrator can
 * set a real role (`accountRoles` still refuses it when permissions are resolved).
 */
export function accountRole(role: unknown): AccountRole {
    if (role === null || role === undefined || role === '') return 'user';
    return isAccountRole(role) ? role : 'viewer';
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
    user: { name: 'Editor', permissions: ['projects.edit'] },
    viewer: { name: 'Viewer', permissions: [] },
    publisher: { name: 'Publisher', permissions: ['project.publish'] }
} satisfies Record<string, { name: string; permissions: Permission[] }>;
export type Account = {
    role?: string | null;
    trustedPublisher?: boolean | null;
    permissions?: readonly Permission[];
};
export function accountRoles(user: Account) {
    if (user.role && !isAccountRole(user.role)) throw Error('Unknown primary account role');
    return [accountRole(user.role), ...(user.trustedPublisher === true ? ['publisher'] : [])];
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
