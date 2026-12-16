import type { Collection } from 'mongodb';

import { budgetMs } from '../../../../../packages/runtime-protocol';
import { limits } from './budget';
import { localUsage } from './isolate';
import type { Minute, Run } from './runs';
import { recentEvents, type Journal } from './trace';

export async function diagnostics(
    runs: Collection<Run>,
    project: string,
    journal?: Collection<Journal>,
    currentIds: string[] = []
) {
    const read = (current: boolean) =>
        runs
            .aggregate<{
                id: string;
                source?: string;
                release?: string;
                paused?: boolean;
                history?: Minute[];
                ready: boolean;
                sequence?: number;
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
                    { $match: { project, ...(current ? { _id: { $in: currentIds } } : {}) } },
                    { $sort: { claimed: -1 } },
                    { $limit: current ? Math.max(1, currentIds.length) : 50 },
                    {
                        $project: {
                            _id: 0,
                            id: '$_id',
                            source: 1,
                            release: 1,
                            paused: 1,
                            ready: {
                                $and: [
                                    { $gt: ['$until', '$$NOW'] },
                                    { $eq: ['$error', false] },
                                    { $eq: ['$generation', '$completedGeneration'] },
                                    { $gt: ['$updated', { $subtract: ['$$NOW', 5000] }] }
                                ]
                            },
                            ...(current
                                ? {
                                      history: {
                                          $filter: {
                                              input: { $ifNull: ['$history', []] },
                                              as: 'bucket',
                                              cond: {
                                                  $gt: [
                                                      '$$bucket.at',
                                                      { $subtract: [{ $toLong: '$$NOW' }, 3600000] }
                                                  ]
                                              }
                                          }
                                      }
                                  }
                                : {}),
                            sequence: 1,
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
    const [recent, current] = await Promise.all([read(false), currentIds.length ? read(true) : []]);
    return {
        current,
        events: journal ? await recentEvents(journal, project) : [],
        recent,
        limits: { ...limits, budgetMs, ...localUsage(project) }
    };
}
