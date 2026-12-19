import type { CollaboratorRole, StageLayout } from '@repo/db/schema';

import { isAdmin } from './authz';
import { hasPermission } from './permissions';

type Member = { email: string; role: CollaboratorRole };
type Person = { email?: string | null; role?: string | null } | null | undefined;

/**
 * The person's role in this project, or null when they are not a member. Roles come from the
 * collaborators alone: whoever created the project holds no role unless listed. The server's
 * checks (`server/projectAuthz.ts`) use this same rule.
 */
export function projectRoleOf(
    project: { collaborators: Member[] },
    person: Person
): CollaboratorRole | null {
    if (!person?.email) return null;
    return project.collaborators.find((c) => c?.email === person.email)?.role ?? null;
}

/**
 * Owners, editors and administrators may change the project; a project viewer only views (decision
 * 107), and an unknown stored role changes nothing (as `canEditProject` checks on the server).
 */
export function canEditIn(project: { collaborators: Member[] }, person: Person) {
    if (!hasPermission(person, 'projects.edit')) return false;
    if (isAdmin(person?.role)) return true;
    const role = projectRoleOf(project, person);
    return role === 'owner' || role === 'editor';
}

/** "16 × 4": a format as people say it, by its wall's columns and rows. */
export function formatLabel(layout: StageLayout) {
    return `${layout.columns} × ${layout.rows}`;
}

/**
 * A new format's name: the wall it was made for ("Laboratory"), so it reads "Laboratory 2 × 2"
 * beside its size (decision 11). A size no wall has is "Custom".
 */
export function formatNameFor(
    layout: StageLayout,
    walls: ReadonlyArray<{ name: string; layout: StageLayout }>
) {
    const key = (l: StageLayout) => [l.columns, l.rows, l.screenWidth, l.screenHeight].join('/');
    return walls.find((wall) => key(wall.layout) === key(layout))?.name ?? 'Custom';
}
