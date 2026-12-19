import { authMiddleware } from '@repo/auth/tanstack/middleware';
import type { AuthContext } from '@repo/db/documents';
import { canMoveFolder, isFolderPath } from '@repo/db/media-folders';
import { hasPermission } from '@repo/db/permissions';
import { createServerFn } from '@tanstack/react-start';

import { PUBLIC_ASSET_PROJECT_ID } from '~/lib/constants';
import { z } from '~/lib/zod';
import { logAuditDenied, logAuditSuccess } from '~/server/audit';
import { dbCol } from '~/server/collections';
import { actorFromAuthContext, canEditProject, canViewProject } from '~/server/projectAuthz';

/**
 * Media folders of one library: a project (its id) or shared media (PUBLIC_ASSET_PROJECT_ID).
 * Project folders follow the project's edit rights; shared folders need `media.public`.
 */
const library = z.string().regex(/^[a-f0-9]{24}$/);
const folder = z.string().refine(isFolderPath, 'Use folder names separated by a single slash.');
const target = z.string().refine((p) => p === '' || isFolderPath(p), 'Choose a folder.');

type Context = { authContext?: AuthContext };

/** Shared media is every public upload; a project library is its own uploads. */
const libraryOf = (id: string) => ({ id, shared: id === PUBLIC_ASSET_PROJECT_ID });

async function allow(context: Context, id: string, operation: string, write: boolean) {
    const auth = context.authContext ?? { guest: true as const };
    const user = 'user' in auth ? auth.user : undefined;
    const actor = actorFromAuthContext({ user });
    const ok =
        !!actor &&
        (id === PUBLIC_ASSET_PROJECT_ID
            ? !write || hasPermission(actor, 'media.public')
            : write
              ? await canEditProject(actor, id)
              : await canViewProject(actor, id));
    if (ok) return actor.email;
    await logAuditDenied({
        action: 'MEDIA_FOLDERS_ACCESS_DENIED',
        actorId: actor?.email ?? null,
        projectId: id,
        resourceType: 'asset',
        reasonCode: write ? 'MEDIA_EDIT_FORBIDDEN' : 'MEDIA_VIEW_FORBIDDEN',
        authContext: auth,
        executionContext: { surface: 'serverfn', operation }
    });
    throw new Error('Access denied');
}

async function done(
    context: Context,
    actor: string,
    id: string,
    action: string,
    operation: string,
    changes: Record<string, string | number>
) {
    await logAuditSuccess({
        action,
        actorId: actor,
        projectId: id,
        resourceType: 'asset',
        changes,
        authContext: context.authContext ?? null,
        executionContext: { surface: 'serverfn', operation }
    });
}

export const $listMediaFolders = createServerFn({ method: 'GET' })
    .validator(z.object({ library }))
    .middleware([authMiddleware])
    .handler(async ({ context, data }) => {
        await allow(context, data.library, '$listMediaFolders', false);
        return dbCol.assets.listFolders(libraryOf(data.library));
    });

export const $createMediaFolder = createServerFn({ method: 'POST' })
    .validator(z.object({ library, path: folder }))
    .middleware([authMiddleware])
    .handler(async ({ context, data }) => {
        const actor = await allow(context, data.library, '$createMediaFolder', true);
        await dbCol.assets.createFolder(libraryOf(data.library), data.path);
        await done(context, actor, data.library, 'MEDIA_FOLDER_CREATED', '$createMediaFolder', {
            path: data.path
        });
    });

/** Rename or move a folder: `to` is its new whole path. */
export const $moveMediaFolder = createServerFn({ method: 'POST' })
    .validator(z.object({ library, from: folder, to: folder }))
    .middleware([authMiddleware])
    .handler(async ({ context, data }) => {
        const actor = await allow(context, data.library, '$moveMediaFolder', true);
        if (!canMoveFolder(data.from, data.to))
            throw new Error('A folder cannot go inside itself.');
        const folders = await dbCol.assets.listFolders(libraryOf(data.library));
        if (!folders.includes(data.from)) throw new Error('That folder is gone.');
        if (folders.includes(data.to))
            throw new Error('There is already a folder ' + data.to + '.');
        await dbCol.assets.moveFolder(libraryOf(data.library), data.from, data.to);
        await done(context, actor, data.library, 'MEDIA_FOLDER_MOVED', '$moveMediaFolder', {
            from: data.from,
            to: data.to
        });
    });

/** Remove a folder; what was in it moves up to its parent. */
export const $removeMediaFolder = createServerFn({ method: 'POST' })
    .validator(z.object({ library, path: folder }))
    .middleware([authMiddleware])
    .handler(async ({ context, data }) => {
        const actor = await allow(context, data.library, '$removeMediaFolder', true);
        await dbCol.assets.removeFolder(libraryOf(data.library), data.path);
        await done(context, actor, data.library, 'MEDIA_FOLDER_REMOVED', '$removeMediaFolder', {
            path: data.path
        });
    });

/** Put uploads of the library in a folder (`''` for Unfiled), creating it if needed. */
export const $moveMediaToFolder = createServerFn({ method: 'POST' })
    .validator(
        z.object({
            library,
            ids: z
                .array(z.string().regex(/^[a-f0-9]{24}$/))
                .min(1)
                .max(500),
            folder: target
        })
    )
    .middleware([authMiddleware])
    .handler(async ({ context, data }) => {
        const actor = await allow(context, data.library, '$moveMediaToFolder', true);
        const moved = await dbCol.assets.moveToFolder(
            data.ids,
            libraryOf(data.library),
            data.folder
        );
        if (moved !== data.ids.length) throw new Error('Some files are no longer here.');
        await done(context, actor, data.library, 'ASSET_MOVED', '$moveMediaToFolder', {
            folder: data.folder,
            count: moved
        });
    });
