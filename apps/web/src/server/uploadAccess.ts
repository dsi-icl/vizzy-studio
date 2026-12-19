import { hasPermission } from '@repo/db/permissions';

import { PUBLIC_ASSET_PROJECT_ID } from '~/lib/constants';
import { collections } from '~/server/collections';
import { canEditProject } from '~/server/projectAuthz';

/**
 * Whether the person an upload token was issued to may still upload with it. Checked each time the
 * token or its transfer is used, so a demotion, a removal from the project or a suspension between
 * issue and use stops the upload: public media needs `media.public`, a project needs edit rights.
 */
export async function uploaderMayUse(owner: { projectId: string; userEmail: string }) {
    const user = await collections.users.findOne(
        { email: owner.userEmail },
        { projection: { email: 1, role: 1, trustedPublisher: 1, banned: 1 } }
    );
    if (!user || user.banned === true) return false;
    const actor = {
        email: owner.userEmail,
        role: user.role ?? undefined,
        trustedPublisher: user.trustedPublisher === true
    };
    try {
        return owner.projectId === PUBLIC_ASSET_PROJECT_ID
            ? hasPermission(actor, 'media.public')
            : await canEditProject(actor, owner.projectId);
    } catch {
        // An unknown stored role grants nothing.
        return false;
    }
}
