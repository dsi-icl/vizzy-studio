import { adminMiddleware } from '@repo/auth/tanstack/middleware';
import { db } from '@repo/db';
import { RolesCollection, roleChange } from '@repo/db/roles';
import { createServerFn } from '@tanstack/react-start';

import { z } from '~/lib/zod';

export const $roles = createServerFn({ method: 'GET' })
    .middleware([adminMiddleware])
    .handler(async () => new RolesCollection(db).snapshot());
export const $changeRole = createServerFn({ method: 'POST' })
    .middleware([adminMiddleware])
    .validator(z.object({ revision: z.number().int().nonnegative(), change: roleChange }))
    .handler(async ({ context, data }) => {
        if (context.authContext.user.impersonatedBy)
            throw Error('Use your own administrator account');
        return new RolesCollection(db).change(context.user.email, data.revision, data.change);
    });
