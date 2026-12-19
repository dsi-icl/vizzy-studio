import {
    ACCOUNT_ROLES,
    accountRole,
    builtins,
    type AccountRole,
    type Permission
} from '@repo/db/permissions';

/**
 * The fixed role ladder (decision 33): Viewer, Editor, Operator, Administrator. Each role adds to
 * the one below. Editor is the `user` account role.
 */
export type PlatformRole = AccountRole;

export const ROLE_LADDER: { id: PlatformRole; name: string; summary: string }[] = [
    {
        id: 'admin',
        name: 'Administrator',
        summary: 'Everything, plus People, Activity and Settings in Operations.'
    },
    {
        id: 'operator',
        name: 'Operator',
        summary:
            'Operations: the facility, signage schedules, projects, media, processing and capacity.'
    },
    {
        id: 'user',
        name: 'Editor',
        summary:
            'Creates projects, edits slides and source and shows drafts on walls that allow them.'
    },
    {
        id: 'viewer',
        name: 'Viewer',
        summary: 'Opens the Gallery and the projects shared with them, and uses controllers.'
    }
];

export const roleOf = accountRole;
/** Position on the ladder, lowest first: a role holds every row of the roles below it. */
export const roleRank = (role: PlatformRole) => ACCOUNT_ROLES.indexOf(role);
export function roleName(role: unknown) {
    return ROLE_LADDER.find((r) => r.id === roleOf(role))!.name;
}

const grants = (id: keyof typeof builtins, permission: Permission) =>
    (builtins[id].permissions as readonly Permission[]).includes(permission);

/**
 * Who publishes, read from the `project.publish` grant that `canPublishProject` checks
 * (`lib/authz.ts`). Every publish route also requires owner or editor access to the project.
 */
const PUBLISH_FROM = [...ROLE_LADDER].reverse().find((r) => grants(r.id, 'project.publish'))!.id;
export const PUBLISHERS = new Intl.ListFormat('en-GB').format([
    ...ROLE_LADDER.filter((r) => grants(r.id, 'project.publish')).map((r) => `${r.name}s`),
    ...(grants('publisher', 'project.publish') ? ['trusted publishers'] : [])
]);

/** What each role can do (A04/role-matrix), lowest role first. */
export const ROLE_MATRIX: { area: string; rows: [string, PlatformRole][] }[] = [
    {
        area: 'Gallery',
        rows: [
            ['Browse and view presentations', 'viewer'],
            ['Use controllers in the room', 'viewer']
        ]
    },
    {
        area: 'Studio',
        rows: [
            ['Create projects', 'user'],
            ['Edit slides and source', 'user'],
            ['Show drafts on walls that allow them', 'user'],
            ['Publish projects they own or edit', PUBLISH_FROM],
            ['Build signage loops from projects they own', 'user']
        ]
    },
    {
        area: 'Operations',
        rows: [
            ['See the facility, content and execution', 'operator'],
            ['Show anything on any wall', 'operator'],
            ['Schedule signage', 'operator'],
            ['Manage shared media', 'operator'],
            ['Retry processing and re-encode media', 'operator'],
            ['Edit any project’s collaborators', 'operator']
        ]
    },
    {
        area: 'Platform',
        rows: [
            ['Manage people and roles', 'admin'],
            ['Act as another person', 'admin'],
            ['Change platform settings', 'admin'],
            ['Read the audit log', 'admin']
        ]
    }
];
