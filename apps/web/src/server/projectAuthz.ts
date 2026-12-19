import '@tanstack/react-start/server-only';
import type { AuthContext, ProjectDocument } from '@repo/db/documents';

import { isAdmin, evaluateAssetReadAccess } from '~/lib/authz';
import { hasPermission } from '~/lib/permissions';
import { publishedMediaLookup } from '~/lib/publishedMedia';
import { uploadOwnerForRevocation } from '~/lib/uploadTokens';
import { dbCol } from '~/server/collections';
import { resolveWallMediaCookieAuthContext } from '~/server/wallMediaCookie';

type Actor = {
    email: string;
    role?: string;
    permissions?: NonNullable<AuthContext['user']>['permissions'];
    trustedPublisher?: boolean;
};

function hasProjectMembership(
    project: Pick<ProjectDocument, 'createdBy' | 'collaborators'>,
    email: string
): boolean {
    if (project.createdBy === email) return true;
    return project.collaborators.some((c) => c?.email === email);
}

function hasCollaboratorRole(
    project: Pick<ProjectDocument, 'collaborators'>,
    email: string,
    roles: string[]
): boolean {
    return project.collaborators.some((c) => c?.email === email && roles.includes(c?.role));
}

export async function canViewProject(actor: Actor, projectId: string): Promise<boolean> {
    if (!projectId) return false;
    if (isAdmin(actor.role)) return true;
    const project = await dbCol.projects.findById(projectId);
    if (!project) return false;
    return hasProjectMembership(project, actor.email);
}

/**
 * Changing a project needs both the Editor rung (`projects.edit`) and the project's owner or editor
 * role: the platform role and the project role intersect (PLT-10), so a Viewer only views.
 */
export async function canEditProject(actor: Actor, projectId: string): Promise<boolean> {
    if (!projectId || !hasPermission(actor, 'projects.edit')) return false;
    if (isAdmin(actor.role)) return true;
    const project = await dbCol.projects.findById(projectId);
    if (!project) return false;
    return hasCollaboratorRole(project, actor.email, ['owner', 'editor']);
}

export async function ownsProject(actor: Actor, projectId: string): Promise<boolean> {
    if (!projectId || !hasPermission(actor, 'projects.edit')) return false;
    if (isAdmin(actor.role)) return true;
    const project = await dbCol.projects.findById(projectId);
    if (!project) return false;
    return hasCollaboratorRole(project, actor.email, ['owner']);
}

export { canPublishProject, canViewProjectAudits } from '~/lib/authz';

export async function resolveProjectIdForCommit(commitId: string): Promise<string | null> {
    if (!commitId) return null;
    const commit = await dbCol.commits.findById(commitId);
    if (!commit?.projectId) return null;
    return String(commit.projectId);
}

export async function resolveProjectIdForAsset(assetId: string): Promise<string | null> {
    if (!assetId) return null;
    const asset = await dbCol.assets.findById(assetId);
    if (!asset?.projectId) return null;
    return String(asset.projectId);
}

export async function resolveProjectIdForUploadToken(token: string) {
    const data = await uploadOwnerForRevocation(token);
    return data?.projectId ?? null;
}

export function actorFromAuthContext(authContext: {
    user?: {
        email?: string | null;
        role?: string | null;
        permissions?: NonNullable<AuthContext['user']>['permissions'];
        trustedPublisher?: boolean | null;
    } | null;
}): Actor | null {
    const email = authContext.user?.email;
    if (!email) return null;
    return {
        email,
        role: authContext.user?.role ?? undefined,
        permissions: authContext.user?.permissions,
        trustedPublisher: authContext.user?.trustedPublisher === true
    };
}

export async function resolveAssetAuthContext(
    request: Request,
    context: { authContext?: AuthContext } | undefined
) {
    const auth = context?.authContext ?? { guest: true };
    if (auth.user || auth.device) return auth;
    const device = await resolveWallMediaCookieAuthContext(request);
    return device ? { ...auth, guest: undefined, device } : auth;
}

const publishedMedia = publishedMediaLookup((project, commit, stage) =>
    dbCol.commits.publishedMedia(project, commit, stage)
);

export function authorizeAssetRead(
    asset: Parameters<typeof evaluateAssetReadAccess>[0],
    auth: AuthContext,
    rendition: Parameters<typeof evaluateAssetReadAccess>[3]
) {
    return evaluateAssetReadAccess(
        asset,
        auth,
        {
            publishedMedia,
            project: (id) => dbCol.projects.findById(id),
            canView: canViewProject,
            wall: (id) => dbCol.walls.findByWallId(id)
        },
        rendition
    );
}
