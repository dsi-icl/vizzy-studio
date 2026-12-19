import type { Collection } from 'mongodb';

import type { createPeerTiles } from './tiles';
export type GatewayMetrics = ReturnType<ReturnType<typeof createPeerTiles>['stats']> & {
    rssBytes: number;
    cpuMs: number;
    screens: number;
    /**
     * Editor sessions open on this gateway (bus scopes and Yjs connections), or null when it
     * cannot count them. Maintenance that rewrites commits runs only when every gateway reports 0.
     */
    editors: number | null;
};
export interface Member {
    _id: string; // Fresh boot ID, including on a restart with the same hostname.
    node: string;
    endpoint: string;
    protocol: number;
    build?: string;
    draining?: boolean;
    metrics?: GatewayMetrics;
    seen: Date;
    expires: Date;
}

export interface WallMonitor {
    _id: string;
    owner: string;
    epoch: number;
    until: Date;
    screens: number;
}

const majority = { writeConcern: { w: 'majority' as const } };

/** Where the gateways register; offline tools read it too. */
export const CLUSTER_MEMBERS = 'vizzyClusterMembers';

export interface ClusterCollections {
    members: Collection<Member>;
    monitors: Collection<WallMonitor>;
}

// Expiration is evaluated by MongoDB. TTL cleanup can run much later.
export function clusterRegistry({ members, monitors }: ClusterCollections, ttlMs: number) {
    const expires = { $add: ['$$NOW', ttlMs] };
    return {
        async initialize() {
            await members.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
        },
        async heartbeat(member: Omit<Member, 'seen' | 'expires'>) {
            await members.updateOne(
                { _id: member._id },
                [
                    {
                        $set: {
                            node: { $literal: member.node },
                            endpoint: { $literal: member.endpoint },
                            protocol: member.protocol,
                            build: { $literal: member.build ?? 'unknown' },
                            draining: member.draining ?? false,
                            metrics: { $literal: member.metrics ?? null },
                            seen: '$$NOW',
                            expires
                        }
                    }
                ],
                { ...majority, upsert: true }
            );
            return members
                .find(
                    { $expr: { $gt: ['$expires', '$$NOW'] } },
                    { readConcern: { level: 'majority' } }
                )
                .toArray();
        },
        async claim(wall: string, owner: string) {
            // Never delete this document on expiry: a replacement must advance the epoch.
            try {
                const next = await monitors.findOneAndUpdate(
                    { _id: wall },
                    [
                        {
                            $replaceWith: {
                                $cond: [
                                    { $lte: [{ $ifNull: ['$until', new Date(0)] }, '$$NOW'] },
                                    {
                                        _id: '$_id',
                                        owner: { $literal: owner },
                                        until: expires,
                                        epoch: { $add: [{ $ifNull: ['$epoch', 0] }, 1] },
                                        screens: 0
                                    },
                                    '$$ROOT'
                                ]
                            }
                        }
                    ],
                    { ...majority, upsert: true, returnDocument: 'after' }
                );
                return next?.owner === owner ? next : null;
            } catch (error) {
                // A live owner already holds the unique _id, including concurrent first claims.
                if ((error as { code?: number }).code === 11000) return null;
                throw error;
            }
        },
        async publish(wall: string, owner: string, epoch: number, screens: number) {
            // The fence and the visible result are written in one conditional operation.
            const result = await monitors.updateOne(
                { _id: wall, owner, epoch, $expr: { $gt: ['$until', '$$NOW'] } },
                [{ $set: { screens, until: expires } }],
                majority
            );
            return result.matchedCount === 1;
        },
        active() {
            return monitors
                .find(
                    { $expr: { $gt: ['$until', '$$NOW'] } },
                    { readConcern: { level: 'majority' } }
                )
                .toArray();
        },
        async leave(id: string) {
            await members.deleteOne({ _id: id }, majority);
        }
    };
}
