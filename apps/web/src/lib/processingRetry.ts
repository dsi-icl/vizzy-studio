import { hasPermission, type Account } from '~/lib/permissions';

/**
 * Who may retry an asset's failed processing (decision 103): anyone who manages processing
 * (Operators and Administrators), and the person who uploaded it while they may still edit its
 * project. The server decides; Media uses the same rule to offer the action.
 */
export function mayRetryProcessing(
    actor: Account & { email: string },
    uploader: string,
    editsProject: boolean
) {
    return hasPermission(actor, 'processing.manage') || (actor.email === uploader && editsProject);
}
