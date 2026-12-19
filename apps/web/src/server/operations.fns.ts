import {
    authMiddleware,
    requirePermission,
    operatorMiddleware
} from '@repo/auth/tanstack/middleware';
import { db } from '@repo/db';
import { hasPermission } from '@repo/db/permissions';
import { createServerFn } from '@tanstack/react-start';

import { mediaPool } from '~/lib/jobs/mediaPool';
import { libraryId, reportOptions } from '~/lib/projectLibrary';
import { z } from '~/lib/zod';

import { logAudit } from './audit';
import { dbCol } from './collections';
import { reportPage, operationHistory, recentActivity } from './governance';
import { maintenance } from './libraryMaintenance';
import { processingPage, processingStates, jobTypes, retryJob } from './operations';
import { retryAssetProcessing } from './processingRetry';
import { actorFromAuthContext, canEditProject } from './projectAuthz';

export const $report = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(reportOptions)
    .handler(({ context, data }) => reportPage(db, context.user, data));
export const $history = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .handler(() => operationHistory(db));
export const $timeline = createServerFn({ method: 'POST' })
    .middleware([operatorMiddleware])
    .validator(libraryId)
    .handler(({ context, data }) => recentActivity(db, data, context.user));
export const $processing = createServerFn({ method: 'POST' })
    .middleware([requirePermission('processing.view')])
    .validator(
        z.object({
            job: libraryId.optional(),
            page: z.number().int().min(0).max(100000),
            type: z.enum(jobTypes).optional(),
            state: z.enum(processingStates).optional()
        })
    )
    .handler(async ({ data, context }) =>
        processingPage(
            db,
            await mediaPool(),
            data,
            hasPermission(context.user, 'processing.manage')
        )
    );
export const $reencodeVideo = createServerFn({ method: 'POST' })
    .middleware([requirePermission('processing.manage')])
    .validator(libraryId)
    .handler(async ({ data, context }) => {
        const { reencodeVideo } = await import('../lib/jobs/reencodeVideo');
        return reencodeVideo(data, context.user.email, (asset, session) =>
            logAudit(
                {
                    action: 'MEDIA_VIDEO_REENCODE',
                    actorId: context.user.email,
                    resourceId: asset,
                    authContext: context.authContext,
                    changes: { originalJob: data }
                },
                session
            )
        );
    });
export const $retryJob = createServerFn({ method: 'POST' })
    .middleware([requirePermission('processing.manage')])
    .validator(libraryId)
    .handler(async ({ data, context }) => {
        await retryJob(db, data);
        await logAudit({
            action: 'MEDIA_JOB_RETRY',
            resourceId: data,
            actorId: context.user.email,
            authContext: context.authContext
        });
        return true;
    });
/** Retries an asset's failed processing from Media: its uploader, Operators and Administrators. */
export const $retryAssetProcessing = createServerFn({ method: 'POST' })
    .middleware([authMiddleware])
    .validator(z.object({ id: libraryId }))
    .handler(async ({ data, context }) => {
        const asset = await dbCol.assets.findById(data.id);
        const actor = actorFromAuthContext(context.authContext);
        if (!asset || asset.deletedAt || !actor) throw Error('Asset not found');
        const job = await retryAssetProcessing(db, actor, asset, canEditProject);
        if (job === 'forbidden') {
            await logAudit({
                action: 'MEDIA_JOB_RETRY',
                outcome: 'denied',
                resourceId: data.id,
                actorId: actor.email,
                authContext: context.authContext
            });
            throw Error('Only its uploader or an Operator can retry this.');
        }
        if (job === 'none') throw Error('This file has no failed processing to retry.');
        await logAudit({
            action: 'MEDIA_JOB_RETRY',
            resourceId: job,
            actorId: actor.email,
            authContext: context.authContext,
            changes: { asset: data.id }
        });
        return true;
    });
export const $refreshIndex = createServerFn({ method: 'POST' })
    .middleware([requirePermission('processing.manage')])
    .handler(async ({ context }) => {
        await maintenance(db).updateOne(
            { _id: await mediaPool() },
            { $set: { requested: new Date() } },
            { upsert: true }
        );
        await logAudit({
            action: 'LIBRARY_INDEX_REFRESH',
            actorId: context.user.email,
            authContext: context.authContext
        });
        return true;
    });

export const $programHealth = createServerFn({ method: 'GET' })
    .middleware([operatorMiddleware])
    .handler(async () => (await import('./workspace/health')).programHealth());
