import { createHash, randomBytes } from 'node:crypto';

import '@tanstack/react-start/server-only';
import type { ClientSession } from 'mongodb';

import { collections, dbCol } from '~/server/collections';

import { wallBindings, wallRevisions, scopedState } from './busState.state';

export interface PortalGrant {
    _id: string;
    wallId: string;
    wallRecord: string;
    revision: number;
    expiresAt: Date;
}
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
let index: Promise<string> | undefined;

// Local scope numbers only exist for one boot. Reconstruct them from the current
// binding and check both the wall incarnation and revision on every request.
async function resolve(wallId: string, revision: number, record?: string) {
    const wall = await dbCol.walls.findByWallId(wallId);
    if (!wall || !revision || wall.bindingRevision !== revision || (record && wall.id !== record))
        return null;
    const { refreshBinding } = await import('~/server/bus/bus.binding');
    await refreshBinding(wallId, revision);
    const scopeId = wallBindings.get(wallId);
    if (scopeId === undefined || wallRevisions.get(wallId) !== revision) return null;
    const scope = scopedState.get(scopeId);
    if (
        !scope ||
        scope.projectId !== wall.boundProjectId ||
        scope.commitId !== wall.boundCommitId ||
        scope.slideId !== wall.boundSlideId
    )
        return null;
    return {
        scopeId,
        wallRecord: wall.id,
        launchId: wall.launchId ?? undefined,
        project: scope.projectId,
        commit: scope.commitId
    };
}

/** The wall no longer shows what the grant was asked for: another session presents there. */
export class WallBindingChanged extends Error {
    constructor() {
        super('Wall binding changed');
    }
}

export async function createPortalToken(
    wallId: string,
    scopeId: number,
    revision = wallRevisions.get(wallId),
    record?: (session: ClientSession) => Promise<void>,
    expected?: { project: string; commit: string; launchId?: string }
) {
    const binding = revision && (await resolve(wallId, revision));
    if (!binding || binding.scopeId !== scopeId || !revision) throw new WallBindingChanged();
    if (
        expected &&
        (expected.project !== binding.project ||
            expected.commit !== binding.commit ||
            (expected.launchId && expected.launchId !== binding.launchId))
    )
        throw new WallBindingChanged();
    const grants = collections.portalGrants;
    await (index ??= grants
        .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
        .catch((error) => {
            index = undefined;
            throw error;
        }));
    const token = 'viz_ctrl_' + randomBytes(24).toString('hex');
    return collections.workspace.client.withSession((session) =>
        session.withTransaction(
            async () => {
                const grant = await grants.findOneAndUpdate(
                    { _id: digest(token) },
                    [
                        {
                            $set: {
                                wallId: { $literal: wallId },
                                wallRecord: binding.wallRecord,
                                revision,
                                expiresAt: { $add: ['$$NOW', 12 * 60 * 60 * 1000] }
                            }
                        }
                    ],
                    { upsert: true, returnDocument: 'after', session }
                );
                if (!grant) throw Error('Unable to issue Portal grant');
                await record?.(session);
                return {
                    token,
                    revision,
                    launchId: binding.launchId,
                    expiresAt: grant.expiresAt.getTime()
                };
            },
            { writeConcern: { w: 'majority' } }
        )
    );
}
export async function validatePortalToken(token: string) {
    if (!/^viz_ctrl_[a-f0-9]{48}$/.test(token)) return null;
    const grant = await collections.portalGrants.findOne(
        { _id: digest(token), $expr: { $gt: ['$expiresAt', '$$NOW'] } },
        { readConcern: { level: 'majority' } }
    );
    if (!grant) return null;
    const { wallId, wallRecord, revision } = grant;
    const binding = await resolve(wallId, revision, wallRecord);
    return binding
        ? { wallId, revision, scopeId: binding.scopeId, expiresAt: grant.expiresAt.getTime() }
        : null;
}
export async function revokePortalToken(token: string) {
    await collections.portalGrants.deleteOne(
        { _id: digest(token) },
        { writeConcern: { w: 'majority' } }
    );
}
