import {
    ACCOUNT_ROLES,
    accountRole,
    builtins,
    roleName as storedRoleName,
    type AccountRole,
    type Permission
} from '@repo/db/permissions';

/**
 * The platform roles (decision 107): Public, User, Operator, Administrator. Each adds to the one
 * below. Public is anyone not signed in and has no account; the other three are account roles,
 * and a person changes between them in People. What someone may do inside a project comes from
 * their project role (owner, editor, viewer).
 */
export type PlatformRole = AccountRole;
export type LadderRole = 'public' | AccountRole;
export const PUBLIC_ROLE = {
    id: 'public' as const,
    name: 'Public',
    summary: 'Anyone not signed in, such as a visitor at the Gallery.'
};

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
        name: builtins.user.name,
        summary:
            'Creates projects, and in the projects they own or edit, edits slides and source and shows drafts on walls that allow them.'
    }
];

export const roleOf = accountRole;
/** Position on the ladder, lowest first: a role holds every row of the roles below it. */
export const roleRank = (role: LadderRole) => ['public', ...ACCOUNT_ROLES].indexOf(role);
/** A stored role that is not one of the three reads as no role (decision 107). */
export const roleName = (role: unknown) => storedRoleName(roleOf(role));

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
export const ROLE_MATRIX: { area: string; rows: [string, LadderRole][] }[] = [
    {
        area: 'Gallery',
        rows: [
            ['Browse public presentations', 'public'],
            ['Open projects shared with them', 'user'],
            ['Use controllers in the room', 'user']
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
