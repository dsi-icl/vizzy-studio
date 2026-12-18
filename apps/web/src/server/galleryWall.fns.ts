import { createServerFn } from '@tanstack/react-start';

import { z } from '~/lib/zod';
import { actorAuthContextMiddleware } from '~/server/auth-context.middleware';
import { dbCol } from '~/server/collections';
import type { AuthContext } from '~/server/requestAuthContext';

/**
 * The name of the wall a Gallery drives, for its room header. An enrolled Gallery reads its own
 * wall; a signed-in person reads any wall's name (the names are listed in Operations anyway).
 */
export const $getGalleryWallName = createServerFn({ method: 'POST' })
    .validator(z.object({ wallId: z.string() }))
    .middleware([actorAuthContextMiddleware])
    .handler(async ({ data, context }) => {
        const authContext = (context as { authContext?: AuthContext } | undefined)?.authContext;
        const device = authContext?.device;
        const ownWall = device?.kind === 'gallery' && device.wallId === data.wallId;
        if (!ownWall && !authContext?.user) return null;
        const wall = await dbCol.walls.findOne({ wallId: data.wallId });
        return wall?.name?.trim() || null;
    });
