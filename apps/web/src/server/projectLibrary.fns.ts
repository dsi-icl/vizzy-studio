import { operatorMiddleware } from '@repo/auth/tanstack/middleware';
import { db } from '@repo/db';
import { createServerFn } from '@tanstack/react-start';

import {
    imageScan,
    staffFilters,
    libraryPage,
    libraryId,
    libraryEdit,
    batch
} from '~/lib/projectLibrary';
import { ASSET_DIR } from '~/lib/serverVariables';
import { libraryReader } from '~/server/libraryStorage';

import { logAudit } from './audit';
import { scanImages } from './libraryOcr';
import {
    matchingIds,
    exportRows,
    staffPage,
    staffDetail,
    staffOptions,
    editLibrary,
    applyBatch
} from './projectLibrary';

// POST keeps private filters and notes out of request URLs.
export const $libraryPage = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(libraryPage)
    .handler(({ data, context }) => staffPage(db, data, context.user));
export const $libraryMatchingIds = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(staffFilters)
    .handler(({ data, context }) => matchingIds(db, data, context.user));
export const $libraryOptions = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .handler(({ context }) => staffOptions(db, context.user.email));
export const $libraryDetail = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(libraryId)
    .handler(({ data }) => staffDetail(db, data));
export const $editLibrary = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(libraryEdit)
    .handler(async ({ context, data }) => {
        const id = await editLibrary(db, context.user.email, data);
        await logAudit({
            action: 'LIBRARY_' + data.action.toUpperCase(),
            actorId: context.user.email,
            resourceId: id,
            authContext: context.authContext,
            executionContext: { surface: 'serverfn', operation: '$editLibrary' }
        });
        return id;
    });
export const $libraryBatch = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(batch)
    .handler(async ({ context, data }) => {
        const action = data.action;
        const visible =
            action.type !== 'collection' && action.type !== 'label' && action.type !== 'undo';
        const results = await applyBatch(db, context.user, data, async (id) => {
            await logAudit({
                action: 'LIBRARY_BATCH_' + action.type.toUpperCase(),
                actorId: context.user.email,
                projectId: visible ? id : null,
                resourceType: 'project',
                resourceId: id,
                changes: {
                    operation: data.operation,
                    ...(action.type === 'metadata'
                        ? { type: action.type, field: action.field }
                        : action)
                },
                authContext: context.authContext,
                executionContext: { surface: 'serverfn', operation: '$libraryBatch' }
            });
            if (visible) process.__BROADCAST_PROJECTS_CHANGED__?.(id);
        });
        if (!data.preview)
            await logAudit({
                action: 'LIBRARY_BATCH_RESULT',
                actorId: context.user.email,
                resourceId: data.operation,
                changes: {
                    type: action.type,
                    ...(action.type === 'metadata' ? { field: action.field } : {}),
                    total: results.length,
                    skipped: results.filter((r) => r.reason).map((r) => r.id)
                },
                authContext: context.authContext
            });
        return results;
    });

export const $libraryExport = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(libraryId.array().min(1).max(100))
    .handler(({ data }) => exportRows(db, data));

export const $scanLibraryImages = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(imageScan)
    .handler(({ context, data }) => scanImages(db, context.user, data, libraryReader(ASSET_DIR)));
