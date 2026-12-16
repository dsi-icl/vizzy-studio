// Application permissions only. Better Auth retains account and session administration.
export const catalogue = {
    'project.publish': 'Publish editable projects',
    'project.audit.view': 'View project audits',
    'signage.manage': 'Manage assigned playlists',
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
export const builtins = {
    admin: { name: 'Administrator', permissions },
    operator: {
        name: 'Operator',
        permissions: [
            'project.publish',
            'project.audit.view',
            'signage.manage',
            'media.public',
            'processing.view'
        ]
    },
    user: { name: 'User', permissions: [] },
    publisher: { name: 'Publisher', permissions: ['project.publish'] },
    signage: { name: 'Signage Manager', permissions: ['signage.manage'] }
} satisfies Record<string, { name: string; permissions: Permission[] }>;
export type Account = {
    role?: string | null;
    trustedPublisher?: boolean | null;
    canManageSignage?: boolean | null;
    permissions?: readonly Permission[];
};
export function accountRoles(user: Account) {
    const role = user.role || 'user';
    if (role !== 'admin' && role !== 'operator' && role !== 'user')
        throw Error('Unknown primary account role');
    return [
        role,
        ...(user.trustedPublisher === true ? ['publisher'] : []),
        ...(user.canManageSignage === true ? ['signage'] : [])
    ];
}
export type RoleDefinition = {
    id: string;
    name: string;
    description: string;
    permissions: Permission[];
    revision: number;
    system: boolean;
};
export function effective(ids: readonly string[], custom: readonly RoleDefinition[] = []) {
    const values = new Set<Permission>();
    for (const id of ids) {
        const list = Object.hasOwn(builtins, id)
            ? builtins[id as keyof typeof builtins].permissions
            : custom.find((r) => r.id === id)?.permissions;
        for (const key of list ?? []) if (Object.hasOwn(catalogue, key)) values.add(key);
    }
    if (values.has('processing.manage')) values.add('processing.view');
    return permissions.filter((p) => values.has(p));
}
export function hasPermission(user: Account | null | undefined, key: Permission) {
    if (!user) return false;
    return (user.permissions ?? effective(accountRoles(user))).includes(key);
}
