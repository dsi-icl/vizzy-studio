import {
    adminMiddleware,
    requirePermission,
    authMiddleware,
    operatorMiddleware
} from '@repo/auth/tanstack/middleware';
import type { AuthContext } from '@repo/db/documents';
import { ACCOUNT_ROLES, isAccountRole } from '@repo/db/permissions';
import { Collaborator } from '@repo/db/schema';
import { StageLayout } from '@repo/db/schema';
import { createServerFn } from '@tanstack/react-start';

import { z } from '~/lib/zod';

import {
    adminCreateWall,
    setTimingProbe,
    reloadWallScreens,
    adminDeleteWall,
    adminDevicesEnrollBySignature,
    adminDeleteDevice,
    adminDevicesList,
    adminGetWall,
    adminListDevicesForWall,
    adminDeletePublicAsset,
    adminListConfig,
    adminGetWallBindingMeta,
    adminGetStats,
    adminListAuditsPage,
    adminListProjects,
    adminUpdateProjectCollaborators,
    adminListPublicAssets,
    adminListUsers,
    adminListWalls,
    adminSetUserBanStatus,
    adminSetUserRole,
    adminSetUserTrustedPublisher,
    adminImpersonateUser,
    adminStopImpersonation,
    adminSendSmtpTest,
    adminSetConfig,
    adminUpdateWall,
    adminUpdateWallAllowLivePreview,
    adminStopPresentation,
    adminWallPresenter
} from './admin';
import { logAuditSuccess } from './audit';
import { collections } from './collections';
import { PEOPLE_QUERY_MIN, findPeople } from './people';

function authContextFromServerFnContext(context: unknown): AuthContext {
    const c = context as
        | { authContext?: AuthContext; user?: { email?: string; role?: string } }
        | undefined;
    if (c?.authContext) return c.authContext;
    const email = c?.user?.email;
    const role = c?.user?.role;
    if (typeof email === 'string' && isAccountRole(role)) {
        return { user: { email, role } };
    }
    return { guest: true };
}

function buildAdminFnAuditContext(context: unknown, operation: string) {
    return {
        authContext: authContextFromServerFnContext(context),
        executionContext: { surface: 'serverfn' as const, operation }
    };
}

export const $adminListUsers = createServerFn({ method: 'GET' })
    .middleware([adminMiddleware])
    .handler(async () => adminListUsers());

export const $adminListProjects = createServerFn({ method: 'GET' })
    .middleware([operatorMiddleware])
    .handler(async () => adminListProjects());

export const $adminUpdateProjectCollaborators = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(
        z.object({
            projectId: z.string(),
            collaborators: z.array(Collaborator)
        })
    )
    .handler(async ({ data, context }) =>
        adminUpdateProjectCollaborators(
            { projectId: data.projectId, collaborators: data.collaborators },
            context.user.email,
            buildAdminFnAuditContext(context, '$adminUpdateProjectCollaborators')
        )
    );

const AuditOutcomeEnum = z.enum(['success', 'denied', 'failure', 'error']);
const AuditResourceTypeEnum = z.enum([
    'project',
    'commit',
    'asset',
    'wall',
    'device',
    'user',
    'upload_token',
    'start_route',
    'ws_message',
    'portal_token',
    'bootstrap',
    'config',
    'smtp',
    'scope',
    'signage_slideshow',
    'unknown'
]);
const AuditSurfaceEnum = z.enum(['http', 'serverfn', 'ws', 'yjs', 'job', 'system', 'unknown']);

export const $adminListAuditsPage = createServerFn({ method: 'GET' })
    .middleware([requirePermission('audit.view')])
    .validator(
        z.object({
            projectId: z.string().nullable().optional(),
            limit: z.number().int().min(1).max(100).optional(),
            cursor: z
                .object({
                    createdAt: z.number().int().min(1),
                    id: z.string().min(1)
                })
                .nullable()
                .optional(),
            outcomes: z.array(AuditOutcomeEnum).max(8).optional(),
            resourceTypes: z.array(AuditResourceTypeEnum).max(20).optional(),
            operation: z.string().min(1).max(120).optional(),
            surface: AuditSurfaceEnum.optional(),
            actorId: z.string().min(1).max(200).optional(),
            reasonCode: z.string().min(1).max(120).optional()
        })
    )
    .handler(async ({ data }) =>
        adminListAuditsPage({
            projectId: data.projectId ?? null,
            limit: data.limit,
            cursor: data.cursor ?? null,
            outcomes: data.outcomes,
            resourceTypes: data.resourceTypes,
            operation: data.operation,
            surface: data.surface,
            actorId: data.actorId,
            reasonCode: data.reasonCode
        })
    );

export const $adminGetStats = createServerFn({ method: 'GET' })
    .middleware([requirePermission('cluster.view')])
    .handler(async () => adminGetStats());

export const $adminListWalls = createServerFn({ method: 'GET' })
    .middleware([requirePermission('walls.manage')])
    .handler(async () => adminListWalls());

export const $adminListPublicAssets = createServerFn({ method: 'GET' })
    .middleware([requirePermission('media.public')])
    .handler(async () => adminListPublicAssets());

export const $adminDeletePublicAsset = createServerFn({ method: 'POST' })
    .middleware([requirePermission('media.public')])
    .validator(z.object({ id: z.string() }))
    .handler(async ({ data, context }) => adminDeletePublicAsset(data.id, context.user.email));

// What a wall shows and who presents it, named before anyone stops it (decision 102).
export const $adminWallPresenter = createServerFn({ method: 'GET' })
    .middleware([requirePermission('walls.manage')])
    .validator(z.object({ wallId: z.string() }))
    .handler(async ({ data }) => adminWallPresenter(data.wallId));

// Ends a presentation without asking the room: the wall page for operators and administrators,
// Studio's stop for administrators only (decision 102).
export const $adminStopPresentation = createServerFn({ method: 'POST' })
    .middleware([requirePermission('walls.manage')])
    .validator(
        z.object({
            wallId: z.string(),
            revision: z.number().int().min(0),
            via: z.enum(['wall', 'studio'])
        })
    )
    .handler(async ({ data, context }) => adminStopPresentation(context.user, data));

export const $adminCreateWall = createServerFn({ method: 'POST' })
    .middleware([requirePermission('walls.manage')])
    .validator(
        z.object({
            wallId: z.string(),
            name: z.string().optional().nullable(),
            site: z.string().optional().nullable(),
            allowLivePreview: z.boolean(),
            layout: StageLayout.nullable()
        })
    )
    .handler(async ({ data, context }) =>
        adminCreateWall({
            wallId: data.wallId,
            name: data.name ?? null,
            site: data.site ?? null,
            allowLivePreview: data.allowLivePreview,
            layout: data.layout,
            actorEmail: context.user.email
        })
    );

export const $adminGetWall = createServerFn({ method: 'GET' })
    .middleware([requirePermission('walls.manage')])
    .validator(z.object({ wallId: z.string() }))
    .handler(async ({ data }) => adminGetWall(data.wallId));

// The set-up dialog saves in one call; the layout is saved only when given.
export const $adminUpdateWall = createServerFn({ method: 'POST' })
    .middleware([requirePermission('walls.manage')])
    .validator(
        z.object({
            wallId: z.string(),
            name: z.string().optional().nullable(),
            site: z.string().optional().nullable(),
            notes: z.string().optional().nullable(),
            layout: StageLayout.nullable().optional()
        })
    )
    .handler(async ({ data, context }) =>
        adminUpdateWall({
            wallId: data.wallId,
            name: data.name ?? null,
            site: data.site ?? null,
            notes: data.notes ?? null,
            layout: data.layout,
            actorEmail: context.user.email
        })
    );

export const $adminUpdateWallAllowLivePreview = createServerFn({ method: 'POST' })
    .middleware([requirePermission('walls.manage')])
    .validator(
        z.object({
            wallId: z.string(),
            allowLivePreview: z.boolean()
        })
    )
    .handler(({ data, context }) =>
        adminUpdateWallAllowLivePreview({
            wallId: data.wallId,
            allowLivePreview: data.allowLivePreview,
            actorEmail: context.user.email
        })
    );

export const $adminDeleteWall = createServerFn({ method: 'POST' })
    .middleware([requirePermission('walls.manage')])
    .validator(z.object({ wallId: z.string() }))
    .handler(async ({ data }) => adminDeleteWall(data.wallId));

export const $adminGetUploadToken = createServerFn({ method: 'POST' })
    .middleware([requirePermission('media.public')])
    .handler(async ({ context }) => {
        const { createUploadToken } = await import('~/lib/uploadTokens');
        const { PUBLIC_ASSET_PROJECT_ID } = await import('~/lib/constants');
        const token = await createUploadToken(PUBLIC_ASSET_PROJECT_ID, context.user.email);
        await logAuditSuccess({
            action: 'ADMIN_UPLOAD_TOKEN_CREATED',
            actorId: context.user.email,
            projectId: PUBLIC_ASSET_PROJECT_ID,
            resourceType: 'upload_token',
            resourceId: `project:${PUBLIC_ASSET_PROJECT_ID}`,
            ...buildAdminFnAuditContext(context, '$adminGetUploadToken')
        });
        return token;
    });

export const $adminGetWallBindingMeta = createServerFn({ method: 'GET' })
    .middleware([requirePermission('walls.manage')])
    .validator(
        z.object({
            boundProjectId: z.string().nullable().optional(),
            boundCommitId: z.string().nullable().optional(),
            boundSlideId: z.string().nullable().optional()
        })
    )
    .handler(async ({ data }) =>
        adminGetWallBindingMeta({
            boundProjectId: data.boundProjectId ?? null,
            boundCommitId: data.boundCommitId ?? null,
            boundSlideId: data.boundSlideId ?? null
        })
    );

export const $adminListConfig = createServerFn({ method: 'GET' })
    .middleware([adminMiddleware])
    .handler(async () => adminListConfig());

export const $adminSetConfig = createServerFn({ method: 'POST' })
    .middleware([adminMiddleware])
    .validator(
        z.object({
            key: z.string(),
            value: z.string()
        })
    )
    .handler(async ({ data, context }) =>
        adminSetConfig(
            { key: data.key, value: data.value, updatedBy: context.user.email },
            buildAdminFnAuditContext(context, '$adminSetConfig')
        )
    );

export const $adminSendSmtpTest = createServerFn({ method: 'POST' })
    .middleware([adminMiddleware])
    .validator(z.object({ to: z.email() }))
    .handler(async ({ data, context }) =>
        adminSendSmtpTest(
            { to: data.to, actorEmail: context.user.email },
            buildAdminFnAuditContext(context, '$adminSendSmtpTest')
        )
    );

export const $adminDevicesList = createServerFn({ method: 'GET' })
    .middleware([requirePermission('devices.manage')])
    .handler(async () => adminDevicesList());

export const $adminDevicesForWall = createServerFn({ method: 'GET' })
    .middleware([requirePermission('walls.manage')])
    .validator(z.object({ wallId: z.string() }))
    .handler(async ({ data }) => adminListDevicesForWall(data.wallId));

export const $adminDevicesEnrollBySignature = createServerFn({ method: 'POST' })
    .middleware([requirePermission('devices.manage')])
    .validator(
        z.object({
            id: z.string(),
            signature: z.string(),
            kind: z.enum(['wall', 'gallery', 'controller']),
            wallId: z.string()
        })
    )
    .handler(async ({ data, context }) =>
        adminDevicesEnrollBySignature({
            id: data.id,
            signature: data.signature,
            kind: data.kind,
            wallId: data.wallId,
            assignedBy: context.user.email
        })
    );

export const $adminDeleteDevice = createServerFn({ method: 'POST' })
    .middleware([requirePermission('devices.manage')])
    .validator(
        z.object({
            id: z.string()
        })
    )
    .handler(async ({ data, context }) =>
        adminDeleteDevice({
            id: data.id,
            deletedBy: context.user.email
        })
    );

export const $adminSetUserBanStatus = createServerFn({ method: 'POST' })
    .middleware([adminMiddleware])
    .validator(
        z.object({
            userId: z.string(),
            banned: z.boolean()
        })
    )
    .handler(async ({ data, context }) =>
        adminSetUserBanStatus({
            userId: data.userId,
            banned: data.banned,
            actorEmail: context.user.email
        })
    );

export const $adminSetUserRole = createServerFn({ method: 'POST' })
    .middleware([adminMiddleware])
    .validator(
        z.object({
            userId: z.string().optional().nullable(),
            userEmail: z.string().optional().nullable(),
            role: z.enum(ACCOUNT_ROLES)
        })
    )
    .handler(async ({ data, context }) =>
        adminSetUserRole({
            userId: data.userId,
            userEmail: data.userEmail,
            role: data.role,
            actorEmail: context.user.email
        })
    );

// Operators and administrators, as before the redesign (decisions 40 and 48).
export const $adminSetUserTrustedPublisher = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(z.object({ userId: z.string(), trustedPublisher: z.boolean() }))
    .handler(async ({ data, context }) =>
        adminSetUserTrustedPublisher({
            userId: data.userId,
            trustedPublisher: data.trustedPublisher,
            actorEmail: context.user.email
        })
    );

// Operators find the person to grant or revoke it, from Operations (decision 97).
export const $operatorFindPeople = createServerFn({ method: 'GET' })
    .middleware([operatorMiddleware])
    .validator(z.object({ query: z.string().trim().min(PEOPLE_QUERY_MIN).max(120) }))
    .handler(({ data, context }) => findPeople(context.user, data.query, collections.users));

export const $adminImpersonateUser = createServerFn({ method: 'POST' })
    .middleware([adminMiddleware])
    .validator(
        z.object({
            userId: z.string()
        })
    )
    .handler(async ({ data, context }) =>
        adminImpersonateUser({
            userId: data.userId,
            actorEmail: context.user.email,
            actorRole: typeof context.user.role === 'string' ? context.user.role : undefined
        })
    );

export const $adminStopImpersonation = createServerFn({ method: 'POST' })
    .middleware([authMiddleware])
    .handler(async ({ context }) =>
        adminStopImpersonation({
            currentEmail: context.user.email,
            currentRole: typeof context.user.role === 'string' ? context.user.role : undefined
        })
    );

export const $adminTimingProbe = createServerFn({ method: 'POST' })
    .middleware([requirePermission('walls.manage')])
    .validator(z.object({ wallId: z.string(), enabled: z.boolean() }))
    .handler(({ data, context }) => setTimingProbe(data.wallId, data.enabled, context.user.email));

export const $adminReloadScreens = createServerFn({ method: 'POST' })
    .middleware([requirePermission('walls.manage')])
    .validator(
        z.object({
            wallId: z.string(),
            node: z.object({ c: z.int().nonnegative(), r: z.int().nonnegative() }).optional()
        })
    )
    .handler(({ data, context }) => reloadWallScreens(data.wallId, data.node, context.user.email));
