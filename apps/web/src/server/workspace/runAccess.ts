import type { AuthContext } from '@repo/db/documents';

/**
 * Who may start, stop and change a project's test runs: any project editor, whom the workspace route
 * has already checked (decision 13d), and never while acting as someone else. Publishing access
 * plays no part.
 */
export function startsTestRuns(auth: AuthContext) {
    return !!auth.user && !auth.user.impersonatedBy;
}
