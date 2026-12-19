import type { AuthContext } from '@repo/db/documents';

import { isAdmin } from '~/lib/authz';

/**
 * Who may start, stop and change a project's test runs: any project editor, whom the workspace route
 * has already checked (decision 13d), and never while acting as someone else. Publishing access
 * plays no part.
 */
export function startsTestRuns(auth: AuthContext) {
    return !!auth.user && !auth.user.impersonatedBy;
}

/**
 * A project's Run page, its logs and its service and task controls: administrators only (decision
 * 60), whatever their publishing access, and never while acting as someone else.
 */
export function runsProjectCode(auth: AuthContext) {
    return isAdmin(auth.user?.role) && !auth.user?.impersonatedBy;
}
