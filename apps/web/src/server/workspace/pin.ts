import type { ClientSession, Collection, MongoClient } from 'mongodb';

import type { Release } from './runs';
import { WorkspaceError } from './store';

// Commit the seal and immutable release together. A failed insert must leave the snapshot reusable.
export async function persistRelease(
    db: { client: MongoClient; releases: Collection<Release> },
    commits: { sealRelease(id: string, artifact: string, session: ClientSession): Promise<void> },
    release: Release,
    record?: (session: ClientSession) => Promise<void>
) {
    try {
        await db.client.withSession((session) =>
            session.withTransaction(
                async () => {
                    await commits.sealRelease(release._id, release.artifact, session);
                    await db.releases.insertOne(release, { session });
                    await record?.(session);
                },
                { writeConcern: { w: 'majority' } }
            )
        );
        return release;
    } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
        const existing = await db.releases.findOne(
            {
                _id: release._id,
                project: release.project,
                stage: release.stage,
                artifact: release.artifact,
                source: release.source
            },
            { readConcern: { level: 'majority' } }
        );
        if (existing) return existing;
        throw new WorkspaceError(
            'Stage revision already pinned. Save a new stage revision to change code.',
            409
        );
    }
}
