import type { CollaboratorRole, StageLayout } from '@repo/db/schema';

import { isAdmin } from './authz';

type Member = { email: string; role: CollaboratorRole };
type Person = { email?: string | null; role?: string | null } | null | undefined;

/** The person's role in this project, or null when they are not a member. */
export function projectRoleOf(
    project: { collaborators: Member[]; createdBy?: string | null },
    person: Person
): CollaboratorRole | null {
    if (!person?.email) return null;
    const member = project.collaborators.find((c) => c.email === person.email);
    if (member) return member.role;
    return project.createdBy === person.email ? 'owner' : null;
}

/** Owners, editors and administrators may change the project (as the server checks). */
export function canEditIn(
    project: { collaborators: Member[]; createdBy?: string | null },
    person: Person
) {
    if (isAdmin(person?.role)) return true;
    const role = projectRoleOf(project, person);
    return role === 'owner' || role === 'editor';
}

/** "16 × 4": a format as people say it, by its wall's columns and rows. */
export function formatLabel(layout: StageLayout) {
    return `${layout.columns} × ${layout.rows}`;
}
