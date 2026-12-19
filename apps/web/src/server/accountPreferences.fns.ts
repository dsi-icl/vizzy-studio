import { authMiddleware } from '@repo/auth/tanstack/middleware';
import { createServerFn } from '@tanstack/react-start';

import { PreferenceChange } from '~/lib/accountPreferences';

import { changePreferences, readPreferences } from './accountPreferences';
import { collections } from './collections';

// Both read and write the signed-in person's own record: neither accepts an account.
export const $getPreferences = createServerFn({ method: 'GET' })
    .middleware([authMiddleware])
    .handler(({ context }) => readPreferences(collections.preferences, context.user.id));

export const $changePreferences = createServerFn({ method: 'POST' })
    .middleware([authMiddleware])
    .validator(PreferenceChange)
    .handler(({ context, data }) =>
        changePreferences(collections.preferences, context.user.id, data)
    );
