import type { AuthContext } from '@repo/db/documents';

import { PUBLIC_ASSET_PROJECT_ID } from './constants';
import { hasPermission } from './permissions';
import { mediaFilename, type publishedMediaLookup } from './publishedMedia';

type RoleHolder = {
    role?: string | null;
};

type PublisherRoleHolder = RoleHolder & {
    trustedPublisher?: boolean | null;
};

export function isAdmin(role: string | null | undefined): boolean {
    return role === 'admin';
}

export function isOperator(role: string | null | undefined): boolean {
    return role === 'operator';
}

export function canViewProjectAudits(actor: RoleHolder | null | undefined): boolean {
    return hasPermission(actor, 'project.audit.view');
}

/**
 * Publishing (decision 40): Operators, Administrators and trusted publishers, for projects they can
 * edit. A Viewer holding the trusted-publisher grant cannot edit, so the grant has no effect until
 * they are an Editor.
 */
export function canPublishProject(actor: PublisherRoleHolder | null | undefined): boolean {
    return hasPermission(actor, 'project.publish') && hasPermission(actor, 'projects.edit');
}

type AccessResult =
    | { allowed: true; public: boolean; projectId: string }
    | {
          allowed: false;
          missing: boolean;
          reason: string;
          statusMessage: string;
          projectId: string | null;
          details?: { wallId: string };
      };

/** Shared with original/preview files: soft deletion hides library entries, not saved references. */
export async function evaluateAssetReadAccess(
    asset: {
        projectId?: unknown;
        public?: boolean | null;
        id?: string;
        url?: string;
        previewUrl?: string | null;
    },
    auth: AuthContext,
    deps: {
        project: (id: string) => Promise<{
            deletedAt?: unknown;
            visibility: string;
            heroImages?: string[];
            stages: Array<{
                id?: string;
                archivedAt?: number | null;
                publishedCommitId?: string | null;
            }>;
        } | null>;
        publishedMedia: ReturnType<typeof publishedMediaLookup>;
        canView: (user: NonNullable<AuthContext['user']>, id: string) => Promise<boolean>;
        wall: (id: string) => Promise<{ boundProjectId?: string | null } | null>;
    },
    rendition: 'file' | 'preview' | 'tiles' = 'file'
): Promise<AccessResult> {
    const projectId =
        typeof asset.projectId === 'string' && asset.projectId ? asset.projectId : null;
    const deny = (
        reason: string,
        statusMessage: string,
        missing = false,
        details?: { wallId: string }
    ): AccessResult => ({
        allowed: false,
        missing,
        reason,
        statusMessage,
        projectId,
        ...(details ? { details } : {})
    });
    if (!projectId) return deny('ASSET_PROJECT_NOT_FOUND', 'Project Not Found', true);
    if (asset.public === true || projectId === PUBLIC_ASSET_PROJECT_ID)
        return { allowed: true, public: true, projectId };
    const project = await deps.project(projectId);
    if (!project || project.deletedAt)
        return deny('ASSET_PROJECT_NOT_FOUND', 'Project Not Found', true);
    if (project.visibility === 'public') {
        const stages = project.stages.filter((s) => !s.archivedAt && s.publishedCommitId);
        const names = [asset.url, ...(rendition === 'preview' ? [asset.previewUrl] : [])]
            .map(mediaFilename)
            .filter((v): v is string => !!v);
        const covers = project.heroImages?.map(mediaFilename);
        if (stages.length && rendition !== 'tiles' && names.some((name) => covers?.includes(name)))
            return { allowed: true, public: true, projectId };
        for (const stage of stages) {
            if (!stage.id || !stage.publishedCommitId) continue;
            const media = await deps.publishedMedia(projectId, stage.publishedCommitId, stage.id);
            if (
                media &&
                (rendition === 'tiles'
                    ? !!asset.id && media.tiles.has(asset.id)
                    : names.some((name) => media.files.has(name)))
            )
                return { allowed: true, public: true, projectId };
        }
    }
    if (!auth.user && !auth.device) return deny('UNAUTHORIZED_GUEST', 'Unauthorized Guest');
    if (
        auth.user &&
        !isAdmin(auth.user.role) &&
        !(await deps.canView({ email: auth.user.email, role: auth.user.role }, projectId)) &&
        !auth.device
    )
        return deny('PROJECT_VIEW_FORBIDDEN', 'Unauthorized');
    // Preserve the existing media rule when both a user and a device are present.
    if (auth.device) {
        const wallId =
            typeof auth.device.wallId === 'string' && auth.device.wallId.length > 0
                ? auth.device.wallId
                : null;
        if (!wallId) return deny('DEVICE_WALL_ID_MISSING', 'Unauthorized Device');
        const wall = await deps.wall(wallId);
        if (!wall || wall.boundProjectId !== projectId)
            return deny('DEVICE_WALL_NOT_BOUND_TO_PROJECT', 'Unauthorized Wall', false, { wallId });
    }
    return { allowed: true, public: false, projectId };
}
