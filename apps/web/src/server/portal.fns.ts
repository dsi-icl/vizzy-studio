import { createServerFn } from '@tanstack/react-start';

import { wallBindings } from '~/lib/busState';
import { createPortalToken } from '~/lib/portalTokens';
import { z } from '~/lib/zod';
import { logAuditDenied, logAudit } from '~/server/audit';
import { actorAuthContextMiddleware } from '~/server/auth-context.middleware';
import type { AuthContext } from '~/server/requestAuthContext';

export const $issueControllerPortalToken = createServerFn({ method: 'POST' })
    .validator(
        z.object({
            wallId: z.string(),
            expected: z
                .object({
                    project: z.string(),
                    commit: z.string(),
                    launchId: z.string().optional()
                })
                .optional()
        })
    )
    .middleware([actorAuthContextMiddleware])
    .handler(async ({ data, context }) => {
        const authContext = (context as { authContext?: AuthContext } | undefined)?.authContext;
        const device = authContext?.device;
        const user = authContext?.user;
        const isGalleryDevice = Boolean(device && device.kind === 'gallery');
        const isAdminUser = user?.role === 'admin';

        if (!isGalleryDevice && !isAdminUser) {
            await logAuditDenied({
                action: 'PORTAL_TOKEN_ISSUE_DENIED',
                reasonCode: 'FORBIDDEN_ROLE',
                resourceType: 'portal_token',
                resourceId: data.wallId,
                authContext: authContext ?? { guest: true },
                executionContext: {
                    surface: 'serverfn',
                    operation: '$issueControllerPortalToken'
                }
            });
            throw new Error('Forbidden');
        }
        if (isGalleryDevice && device?.wallId && device.wallId !== data.wallId) {
            await logAuditDenied({
                action: 'PORTAL_TOKEN_ISSUE_DENIED',
                reasonCode: 'FORBIDDEN_WALL_SCOPE',
                resourceType: 'portal_token',
                resourceId: data.wallId,
                authContext: authContext ?? { guest: true },
                executionContext: {
                    surface: 'serverfn',
                    operation: '$issueControllerPortalToken'
                }
            });
            throw new Error('Forbidden');
        }

        const { refreshBinding } = await import('~/server/bus/bus.binding');
        await refreshBinding(data.wallId);
        const scopeId = wallBindings.get(data.wallId);
        if (scopeId === undefined) {
            throw new Error('Wall is not currently bound');
        }
        return createPortalToken(
            data.wallId,
            scopeId,
            undefined,
            (session) =>
                logAudit(
                    {
                        action: 'PORTAL_TOKEN_ISSUED',
                        resourceType: 'portal_token',
                        resourceId: data.wallId,
                        authContext,
                        executionContext: {
                            surface: 'serverfn',
                            operation: '$issueControllerPortalToken'
                        }
                    },
                    session
                ),
            data.expected
        );
    });
