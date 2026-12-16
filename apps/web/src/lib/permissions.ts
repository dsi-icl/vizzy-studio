// Account-level grants only. Resource checks (project membership, wall and
// publication state, impersonation) are deliberately made by the caller.
type Account = {
    role?: string | null;
    trustedPublisher?: boolean | null;
    canManageSignage?: boolean | null;
};

const grants = {
    'project.publish': 'trustedPublisher',
    'signage.manage': 'canManageSignage',
    'project.audit.view': null
} as const;
type Permission = keyof typeof grants;
const staff: readonly Permission[] = ['project.publish', 'signage.manage', 'project.audit.view'];
const defaults: Readonly<Partial<Record<string, readonly Permission[]>>> = {
    admin: staff,
    operator: staff
};

export function hasPermission(account: Account | null | undefined, permission: Permission) {
    if (!account) return false;
    const role = account.role;
    if (role && Object.hasOwn(defaults, role) && defaults[role]?.includes(permission)) return true;
    const grant = grants[permission];
    return grant !== null && account[grant] === true;
}
