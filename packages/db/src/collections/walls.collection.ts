import '@tanstack/react-start/server-only';
import type { ClientSession, Db, Document } from 'mongodb';

import type { WallDocument } from '../documents';
import { type MigrationMap, type PublicDoc, toEpoch, BaseCollection } from './_base';

export interface TakeoverRequest {
    requestId: string;
    requesterEmail: string | null;
    requesterName: string | null;
    projectId: string;
    commitId: string;
    slideId: string;
    loopName: string | null;
    requestedAt: number;
    expiresAt: number;
    /** The gateway (cluster boot) holding the request; its answer only lands there. */
    gateway: string;
}

export class WallsCollection extends BaseCollection<WallDocument> {
    readonly collectionName = 'walls';
    readonly currentVersion = 2;

    protected readonly migrations: MigrationMap = {
        0: (doc) => ({
            ...doc,
            createdAt: toEpoch(doc.createdAt ?? Date.now()),
            lastSeen: toEpoch(doc.lastSeen ?? Date.now()),
            ...(doc.updatedAt != null ? { updatedAt: toEpoch(doc.updatedAt) } : {})
        }),
        1: (doc) => doc
    };

    async taskBinding(project: string, commit: string, session?: import('mongodb').ClientSession) {
        const filter = {
            boundSource: { $in: ['gallery', 'signage'] },
            boundProjectId: project,
            boundCommitId: commit
        };
        if (!session) return !!(await this.raw.findOne(filter, { projection: { _id: 1 } }));
        return !!(
            await this.raw.updateOne(
                filter,
                { $set: { workspaceTaskFence: crypto.randomUUID() } },
                { session }
            )
        ).matchedCount;
    }
    constructor(db: Db) {
        super(db.collection('walls'));
    }

    protected fromDB(doc: Document): WallDocument {
        const {
            boundByEmail: _owner,
            workspaceTaskFence: _fence,
            navigationLog: _log,
            takeoverRequest: _request,
            ...visible
        } = doc;
        const base = super.fromDB(visible) as unknown as WallDocument & {
            wallId: unknown;
            name: unknown;
            boundProjectId?: unknown;
            boundCommitId?: unknown;
            boundSlideId?: unknown;
        };

        return {
            ...base,
            wallId: typeof base.wallId === 'string' ? base.wallId : String(base.wallId ?? ''),
            name: typeof base.name === 'string' ? base.name : String(base.name ?? ''),
            boundProjectId: base.boundProjectId ? String(base.boundProjectId) : null,
            boundCommitId: base.boundCommitId ? String(base.boundCommitId) : null,
            boundSlideId: base.boundSlideId ? String(base.boundSlideId) : null
        };
    }

    /**
     * A signage takeover waiting for an operator (GAL-66, GAL-88), persisted so any gateway's
     * Operations view lists it and an operator's answer is taken once. A newer request replaces it.
     */
    /** Flag a live binding kept only because peer presence stayed unknown (Needs attention). */
    async markPresenceUnknown(wallId: string, revision: number, since: number) {
        await this.raw.updateOne(
            { wallId, bindingRevision: revision, presenceUnknownSince: null },
            { $set: { presenceUnknownSince: since } }
        );
    }

    async clearPresenceUnknown(wallId: string, revision: number) {
        await this.raw.updateOne(
            { wallId, bindingRevision: revision },
            { $set: { presenceUnknownSince: null } }
        );
    }

    async openTakeoverRequest(wallId: string, request: TakeoverRequest) {
        await this.raw.updateOne({ wallId }, { $set: { takeoverRequest: request } });
    }

    /** Settle a request: it leaves the queue. Returns it if it was still waiting. */
    async closeTakeoverRequest(wallId: string, requestId: string, unexpiredAt?: number) {
        const row = await this.raw.findOneAndUpdate(
            {
                wallId,
                'takeoverRequest.requestId': requestId,
                ...(unexpiredAt === undefined
                    ? {}
                    : { 'takeoverRequest.expiresAt': { $gt: unexpiredAt } })
            },
            { $unset: { takeoverRequest: '' } },
            { projection: { takeoverRequest: 1 } }
        );
        return (row?.takeoverRequest as TakeoverRequest | undefined) ?? null;
    }

    async listTakeoverRequests(now: number) {
        const rows = await this.raw
            .find({ 'takeoverRequest.expiresAt': { $gt: now } })
            .project<{ wallId: string; name: string; takeoverRequest: TakeoverRequest }>({
                wallId: 1,
                name: 1,
                takeoverRequest: 1
            })
            .toArray();
        return rows.map(({ wallId, name, takeoverRequest }) => ({
            wallId,
            wallName: name,
            ...takeoverRequest
        }));
    }

    /** Who presents a live binding from Studio; private, so read only for a stop (decision 102). */
    async liveOwner(wallId: string, bindingRevision: number): Promise<string | null> {
        const row = await this.raw.findOne(
            { wallId, bindingRevision, boundSource: 'live' },
            { projection: { boundByEmail: 1 } }
        );
        return typeof row?.boundByEmail === 'string' ? row.boundByEmail : null;
    }

    async ownsLiveBinding(wallId: string, bindingRevision: number, boundByEmail: string) {
        return !!(await this.raw.findOne(
            { wallId, bindingRevision, boundByEmail, boundSource: 'live' },
            { projection: { _id: 1 } }
        ));
    }

    async navigationLog(wallId: string, launchId: string, commit: string) {
        const row = await this.raw.findOne(
            { wallId, launchId, boundCommitId: commit },
            { projection: { navigationLog: 1 } }
        );
        return (row?.navigationLog ?? []).filter(
            (n: { launchId: string }) => n.launchId === launchId
        ) as { launchId: string; sequence: number; slideId: string; effectiveAt: number }[];
    }
    async findByWallId(wallId: string): Promise<PublicDoc<WallDocument> | null> {
        return this.findOne({ wallId });
    }

    async refreshLivePrograms(boundCommitId: string, slides: string[]) {
        if (!slides.length) return [];
        const filter = {
            boundCommitId,
            boundSource: 'live',
            boundSlideId: { $in: slides },
            programPreview: null
        };
        const targets = await this.raw.find(filter, { projection: { wallId: 1 } }).toArray();
        if (!targets.length) return [];
        const wallIds = targets.map((row) => row.wallId as string);
        const now = Date.now();
        await this.raw.updateMany(
            { ...filter, wallId: { $in: wallIds } },
            { $inc: { bindingRevision: 1 }, $set: { bindingTime: now, updatedAt: now } },
            { writeConcern: { w: 'majority' } }
        );
        return wallIds;
    }

    /** The wall record doubles as the authorization record for media requests.
     * Commit the new binding and its generation in a single conditional write. */
    async changeBinding(
        wallId: string,
        expected: number,
        next: {
            projectId: string;
            commitId: string;
            slideId: string;
            launchId?: string;
            bindingTime?: number;
            boundByEmail?: string;
            programPreview?: WallDocument['programPreview'];
            source: NonNullable<WallDocument['boundSource']>;
        } | null
    ): Promise<boolean> {
        const bindings = this.raw as unknown as import('mongodb').Collection<
            WallDocument & {
                navigationLog: {
                    launchId: string;
                    sequence: number;
                    slideId: string;
                    effectiveAt: number;
                }[];
            }
        >;
        const result = await bindings.updateOne(
            {
                wallId,
                ...(next?.programPreview ? { allowLivePreview: true } : {}),
                ...(expected === 0
                    ? { $or: [{ bindingRevision: { $exists: false } }, { bindingRevision: 0 }] }
                    : { bindingRevision: expected })
            },
            {
                $set: {
                    boundByEmail: next?.source === 'live' ? (next.boundByEmail ?? null) : null,
                    programPreview: next?.programPreview ?? null,
                    launchId: next?.launchId ?? null,
                    bindingTime: next?.bindingTime ?? Date.now(),
                    boundProjectId: next?.projectId ?? null,
                    boundCommitId: next?.commitId ?? null,
                    boundSlideId: next?.slideId ?? null,
                    boundSource: next?.source ?? null,
                    presenceUnknownSince: null,
                    updatedAt: Date.now()
                },
                ...(next?.launchId && next.source === 'gallery'
                    ? {
                          $push: {
                              navigationLog: {
                                  $each: [
                                      {
                                          launchId: next.launchId,
                                          sequence: expected + 1,
                                          slideId: next.slideId,
                                          effectiveAt: next.bindingTime ?? Date.now()
                                      }
                                  ],
                                  $slice: -128
                              }
                          }
                      }
                    : {}),
                $inc: { bindingRevision: 1 }
            },
            { writeConcern: { w: 'majority' } }
        );
        return result.matchedCount === 1;
    }

    // An editor takeover is durable across planner changes. Only write walls
    // whose desired presentation changed, including transitions into blank gaps.
    async publishSignage(
        ids: string[],
        current: { projectId: string; commitId: string; slideId: string } | null,
        session: ClientSession
    ) {
        const desired = {
            boundSource: 'signage',
            boundProjectId: current?.projectId ?? null,
            boundCommitId: current?.commitId ?? null,
            boundSlideId: current?.slideId ?? null
        };
        const result = await this.raw.updateMany(
            { wallId: { $in: ids }, boundSource: { $ne: 'live' }, $nor: [desired] },
            {
                $set: {
                    ...desired,
                    boundByEmail: null,
                    launchId: null,
                    bindingTime: Date.now(),
                    updatedAt: Date.now()
                },
                $inc: { bindingRevision: 1 }
            },
            { session }
        );
        return result.modifiedCount;
    }

    // Reconciliation scans raw revisions before any repository reads. Do this
    // atomically, including when several gateways boot together. Live sessions
    // belonged to an editor process that no longer exists after the upgrade.
    async upgradeLegacyBindings() {
        const restore = {
            $and: [
                { $in: ['$boundSource', ['gallery', 'signage']] },
                { $ne: [{ $ifNull: ['$boundCommitId', null] }, null] },
                { $ne: [{ $ifNull: ['$boundSlideId', null] }, null] }
            ]
        };
        return this.raw.updateMany(
            { bindingRevision: { $exists: false }, boundProjectId: { $ne: null } },
            [
                {
                    $set: {
                        bindingRevision: 1,
                        boundSource: { $cond: [restore, '$boundSource', null] },
                        boundProjectId: { $cond: [restore, '$boundProjectId', null] },
                        boundCommitId: { $cond: [restore, '$boundCommitId', null] },
                        boundSlideId: { $cond: [restore, '$boundSlideId', null] }
                    }
                }
            ],
            { writeConcern: { w: 'majority' } }
        );
    }

    async listBindingRevisions(wallId?: string) {
        return this.raw
            .find<{ wallId: string; bindingRevision: number }>(
                { bindingRevision: { $gt: 0 }, ...(wallId ? { wallId } : {}) },
                {
                    projection: { _id: 0, wallId: 1, bindingRevision: 1 },
                    readConcern: { level: 'majority' }
                }
            )
            .toArray();
    }

    /** Returns all wallId strings — used for lightweight stats lookups. */
    async listWallIds(): Promise<string[]> {
        const walls = await this.raw.find({}).project({ wallId: 1 }).toArray();
        return walls
            .map((wall) => wall.wallId)
            .filter((id): id is string => typeof id === 'string');
    }

    async touchLastSeen(wallId: string): Promise<void> {
        const now = Date.now();
        await this.raw.updateOne(
            { wallId },
            { $set: { lastSeen: now, updatedAt: now, _version: this.currentVersion } }
        );
    }

    /**
     * Update fields on a wall identified by its `wallId` string (not `_id`).
     * Stamps `updatedAt` and `_version` automatically.
     * Use for hot-path updates (bind/unbind) where only `wallId` is available.
     */
    async updateByWallId(
        wallId: string,
        fields: Partial<Omit<WallDocument, '_id' | 'id' | 'createdAt' | '_version'>>
    ): Promise<void> {
        await this.raw.updateOne(
            { wallId },
            {
                $set: { ...fields, updatedAt: Date.now(), _version: this.currentVersion }
            }
        );
    }
}
