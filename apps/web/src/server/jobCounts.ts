import { operationsCollections } from '@repo/db/project-library';
import type { Db, ObjectId, Document } from 'mongodb';

import type { JobType, JobStatus } from '../lib/jobs/types';

type Total = { _id: { type: JobType; status: JobStatus }; count: number };
type Snapshot = { through: number; built: number; completed: Map<JobType, number> };
const history = new WeakMap<Db, Promise<Snapshot>>();
const minute = 60000;
const group = { $group: { _id: { type: '$type', status: '$status' }, count: { $sum: 1 } } };

// Completed jobs are terminal. Seal only older completions, leaving a minute
// of overlap for concurrent writers. Periodically rebase after retention or
// manual repairs. This cache never contains asset names, IDs or permissions.
async function checkpoint(db: Db, now: number, previous?: Promise<Snapshot>): Promise<Snapshot> {
    const old = await previous;
    if (old && now - old.through < 2 * minute) return old;
    const reuse = old && now - old.built < 30 * minute ? old : undefined;
    const through = now - minute;
    const completed = new Map(reuse?.completed);
    const match = {
        status: 'completed',
        completedAt: { $lt: new Date(through), ...(reuse ? { $gte: new Date(reuse.through) } : {}) }
    };
    const jobs = operationsCollections(db).jobs;
    for await (const row of jobs.aggregate<Total>([{ $match: match }, group])) {
        const key = row._id.type;
        completed.set(key, (completed.get(key) ?? 0) + row.count);
    }
    return { completed, through, built: reuse?.built ?? now };
}
export async function jobCounts(
    db: Db,
    query: { _id?: ObjectId; type?: JobType },
    now = Date.now()
) {
    const totals = new Map<JobStatus, number>();
    let match: Document = query;
    if (!query._id) {
        const next = checkpoint(db, now, history.get(db));
        history.set(db, next);
        let snapshot: Snapshot;
        try {
            snapshot = await next;
        } catch (error) {
            if (history.get(db) === next) history.delete(db);
            throw error;
        }
        for (const [type, n] of snapshot.completed)
            if (!query.type || query.type === type)
                totals.set('completed', (totals.get('completed') ?? 0) + n);
        match = {
            ...query,
            $or: [
                { status: { $in: ['queued', 'running', 'failed', 'stalled'] } },
                { status: 'completed', completedAt: { $gte: new Date(snapshot.through) } },
                { status: 'completed', completedAt: null }
            ]
        };
    }
    for await (const row of operationsCollections(db).jobs.aggregate<Total>([
        { $match: match },
        group
    ])) {
        const status = row._id.status;
        totals.set(status, (totals.get(status) ?? 0) + row.count);
    }
    return totals;
}
