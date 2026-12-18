import '@tanstack/react-start/server-only';
import type { Db } from 'mongodb';
import { ObjectId } from 'mongodb';

import { RELEASE_SEQUENCES, releaseSequenceKey, type ReleaseSequence } from './commits.collection';

/** A saved version that was published before release numbers were stored. */
export type ReleaseCandidate = {
    id: string;
    projectId: string;
    stageId: string;
    /** When it was first published, from the audit log; missing when the log has no record. */
    firstPublishedAt?: number;
    createdAt: number;
};

export type PlannedRelease = { id: string; key: string; releaseNumber: number };

/**
 * Number existing releases per format in the order they were first published (decision 92).
 * Versions with no publish record follow their creation time. Numbering continues after the
 * format's counter, so a number already given by a publish is never reused.
 */
export function planReleaseNumbers(
    candidates: ReleaseCandidate[],
    counters: Map<string, number>
): PlannedRelease[] {
    const byFormat = new Map<string, ReleaseCandidate[]>();
    for (const c of candidates) {
        const key = releaseSequenceKey(c.projectId, c.stageId);
        byFormat.set(key, [...(byFormat.get(key) ?? []), c]);
    }
    const plan: PlannedRelease[] = [];
    for (const [key, rows] of byFormat) {
        rows.sort(
            (a, b) =>
                (a.firstPublishedAt ?? a.createdAt) - (b.firstPublishedAt ?? b.createdAt) ||
                a.id.localeCompare(b.id)
        );
        let last = counters.get(key) ?? 0;
        for (const row of rows) plan.push({ id: row.id, key, releaseNumber: ++last });
    }
    return plan;
}

/**
 * The one-off backfill for decision 92, run by `apps/web/tools/number-releases.ts`. A release is a
 * saved version that is published now, has a publish record in the audit log, or was sealed by a
 * canvas publish. Dry run unless `apply`; applying numbers only versions that still have none,
 * taking each number from the format's counter as a publish does.
 */
export async function numberExistingReleases(db: Db, apply: boolean): Promise<PlannedRelease[]> {
    const commits = db.collection('commits');
    const sequences = db.collection<ReleaseSequence>(RELEASE_SEQUENCES);
    const projects = await db
        .collection('projects')
        .find({}, { projection: { stages: 1 } })
        .toArray();
    const published = projects.flatMap((p) =>
        ((p.stages ?? []) as { publishedCommitId?: unknown }[])
            .map((s) => s.publishedCommitId)
            .filter((id) => !!id)
            .map(String)
    );
    const records = await db
        .collection('audits')
        .aggregate<{ _id: string; at: number }>([
            {
                $match: {
                    action: 'STAGE_PUBLISHED',
                    'changes.publishedCommitId': { $type: 'string' }
                }
            },
            { $group: { _id: '$changes.publishedCommitId', at: { $min: '$createdAt' } } }
        ])
        .toArray();
    const firstPublished = new Map(records.map((r) => [r._id, r.at]));
    const ids = [...new Set([...published, ...firstPublished.keys()])].filter((id) =>
        ObjectId.isValid(id)
    );
    const rows = await commits
        .find<{
            _id: ObjectId;
            projectId: unknown;
            stageId: string;
            createdAt: number | Date;
        }>(
            {
                isMutableHead: { $ne: true },
                isAutoSave: { $ne: true },
                releaseNumber: { $exists: false },
                $or: [
                    { _id: { $in: ids.map((id) => new ObjectId(id)) } },
                    { releaseArtifact: 'canvas' }
                ]
            },
            { projection: { projectId: 1, stageId: 1, createdAt: 1 } }
        )
        .toArray();
    const candidates = rows.map((r) => ({
        id: r._id.toHexString(),
        projectId: String(r.projectId),
        stageId: r.stageId,
        firstPublishedAt: firstPublished.get(r._id.toHexString()),
        createdAt: r.createdAt instanceof Date ? r.createdAt.getTime() : Number(r.createdAt)
    }));
    const keys = [...new Set(candidates.map((c) => releaseSequenceKey(c.projectId, c.stageId)))];
    const counters = new Map(
        (await sequences.find({ _id: { $in: keys } }).toArray()).map((s) => [s._id, s.last])
    );
    const plan = planReleaseNumbers(candidates, counters);
    if (!apply) return plan;
    // Take each number from the counter as a publish does, in the planned order, so a publish
    // running meanwhile can never be given the same number.
    const applied: PlannedRelease[] = [];
    for (const row of plan) {
        const counter = await sequences.findOneAndUpdate(
            { _id: row.key },
            { $inc: { last: 1 } },
            { upsert: true, returnDocument: 'after', writeConcern: { w: 'majority' } }
        );
        const set = await commits.updateOne(
            { _id: new ObjectId(row.id), releaseNumber: { $exists: false } },
            { $set: { releaseNumber: counter!.last } },
            { writeConcern: { w: 'majority' } }
        );
        if (set.matchedCount) applied.push({ ...row, releaseNumber: counter!.last });
    }
    return applied;
}
