import type { Collection } from 'mongodb';

import { budgetMs } from '../../../../../packages/runtime-protocol';
import { limits } from './budget';
import type { Run } from './runs';
import { recentEvents, type Journal } from './trace';

export async function diagnostics(
    runs: Collection<Run>,
    project: string,
    journal?: Collection<Journal>
) {
    const recent = await runs
        .aggregate<{
            id: string;
            source?: string;
            release?: string;
            generation?: number;
            controlVersion?: string;
            status?: string;
            progress?: number;
            active: boolean;
            workerNode?: string | null;
            expires: number | null;
            pending: number;
            error: boolean;
            due: number | null;
            updated: number | null;
            durationMs: number | null;
            failures: number;
            lastFailure: string | null;
            failedAt: number | null;
            recoveries: number;
            resumed: number | null;
        }>(
            [
                { $match: { project } },
                { $sort: { claimed: -1 } },
                { $limit: 50 },
                {
                    $project: {
                        _id: 0,
                        id: '$_id',
                        source: 1,
                        release: 1,
                        generation: 1,
                        status: 1,
                        progress: 1,
                        controlVersion: 1,
                        active: { $gt: ['$until', '$$NOW'] },
                        workerNode: 1,
                        expires: { $toLong: '$until' },
                        pending: { $size: { $ifNull: ['$commands', []] } },
                        error: { $ifNull: ['$error', false] },
                        due: { $toLong: '$due' },
                        updated: { $toLong: '$updated' },
                        durationMs: { $ifNull: ['$durationMs', null] },
                        failures: { $ifNull: ['$failures', 0] },
                        lastFailure: { $ifNull: ['$lastFailure', null] },
                        failedAt: { $toLong: '$failedAt' },
                        recoveries: { $ifNull: ['$recoveries', 0] },
                        resumed: { $toLong: '$resumed' }
                    }
                }
            ],
            { readConcern: { level: 'majority' } }
        )
        .toArray();
    return {
        events: journal ? await recentEvents(journal, project) : [],
        recent,
        limits: { ...limits, budgetMs }
    };
}
