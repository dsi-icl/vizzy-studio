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
 * Owners, editors and administrators may change the project, and only from the Editor rung up: a
 * Viewer only views (as `canEditProject` checks on the server).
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
