import '@tanstack/react-start/server-only';
import type { Db } from 'mongodb';

import type { UserDocument } from '../documents';
import {
    accountRole,
    accountRoles,
    ACCOUNT_ROLES,
    effective,
    type Account,
    type AccountRole
} from '../permissions';

// The role ladder is fixed (decision 33): permissions come from the built-in roles only.
export const assigned = (u: UserDocument) => accountRoles(u);
export class RolesCollection {
    constructor(private readonly db: Db) {}
    private get users() {
        return this.db.collection<UserDocument>('user');
    }
    private get state() {
        return this.db.collection<{ _id: string; revision: number }>('rolePolicy');
    }
    /**
     * Where an account starts on the ladder (PLT-10): Editor when it publishes, held the retired
     * signage flag, or is owner or editor of a project that is not deleted; Viewer otherwise.
     */
    async startingRole(user: {
        email: string;
        trustedPublisher?: boolean | null;
        canManageSignage?: boolean | null;
    }): Promise<Extract<AccountRole, 'user' | 'viewer'>> {
        if (user.trustedPublisher === true || user.canManageSignage === true) return 'user';
        const works = await this.db.collection('projects').findOne(
            {
                deletedAt: null,
                $or: [
                    { createdBy: user.email },
                    {
                        collaborators: {
                            $elemMatch: { email: user.email, role: { $in: ['owner', 'editor'] } }
                        }
                    }
                ]
            },
            { projection: { _id: 1 } }
        );
        return works ? 'user' : 'viewer';
    }
    /**
     * One-off move of existing accounts onto the ladder with a Viewer rung (PLT-10). Editors
     * (`user`) and accounts with no role take their starting role; other roles stay. Each change
     * keeps the previous role in `ladderMigration` and is conditional on the role read, so a
     * concurrent change wins. Dry run unless `apply`.
     */
    async moveToLadder(apply: boolean) {
        const plan: { email: string; from: string | null; to: AccountRole }[] = [];
        for await (const u of this.users.find(
            { $or: [{ role: 'user' }, { role: null }, { role: '' }] },
            { projection: { email: 1, role: 1, trustedPublisher: 1, canManageSignage: 1 } }
        )) {
            const to = await this.startingRole(u as typeof u & { canManageSignage?: boolean });
            const from = u.role || null;
            if (from === to) continue;
            if (apply) {
                const result = await this.users.updateOne(
                    { _id: u._id, role: u.role ?? null },
                    {
                        $set: {
                            role: to,
                            roleIds: accountRoles({
                                role: to,
                                trustedPublisher: u.trustedPublisher
                            }),
                            ladderMigration: { role: from, at: Date.now() },
                            updatedAt: new Date()
                        }
                    },
                    { writeConcern: { w: 'majority' } }
                );
                if (!result.modifiedCount) continue;
            }
            plan.push({ email: u.email, from, to });
        }
        const unknown = await this.users.countDocuments({
            role: { $nin: [...ACCOUNT_ROLES, null, ''] }
        });
        if (apply && plan.length)
            await this.state.updateOne(
                { _id: 'global' },
                { $inc: { revision: 1 } },
                { upsert: true }
            );
        return { plan, unknown };
    }
    async revision() {
        return (await this.state.findOne({ _id: 'global' }))?.revision ?? 0;
    }
    async accountChanged(email: string) {
        const user = await this.users.findOne({ email });
        if (user)
            await this.users.updateOne(
                { _id: user._id, roleIds: user.roleIds ?? { $exists: false } },
                { $set: { roleIds: assigned(user), permissionsVersion: 1 } }
            );
        await this.state.updateOne({ _id: 'global' }, { $inc: { revision: 1 } }, { upsert: true });
    }
    async migrate() {
        await this.state.updateOne(
            { _id: 'global' },
            { $setOnInsert: { revision: 0 } },
            { upsert: true }
        );
        let changed = 0;
        for await (const u of this.users.find(
            { permissionsVersion: { $exists: false } },
            { projection: { role: 1, trustedPublisher: 1 } }
        )) {
            const legacy = {
                role: u.role ?? null,
                trustedPublisher: u.trustedPublisher ?? null
            };
            const result = await this.users.updateOne(
                { _id: u._id, permissionsVersion: { $exists: false }, ...legacy },
                {
                    $set: {
                        roleIds: accountRoles(u),
                        permissionsVersion: 1,
                        roleMigration: { ...legacy, at: Date.now() }
                    }
                },
                { writeConcern: { w: 'majority' } }
            );
            changed += result.modifiedCount;
        }
        return changed;
    }
    async resolve<T extends Account & { email: string }>(user: T) {
        const current = await this.users.findOne(
            { email: user.email },
            {
                projection: {
                    role: 1,
                    trustedPublisher: 1,
                    roleIds: 1,
                    permissionsVersion: 1
                }
            }
        );
        if (!current) throw Error('Account unavailable');
        const ids = assigned(current);
        if (!current.permissionsVersion) {
            await this.users.updateOne(
                { _id: current._id, permissionsVersion: { $exists: false } },
                {
                    $set: {
                        permissionsVersion: 1,
                        roleIds: ids,
                        roleMigration: {
                            role: current.role ?? null,
                            trustedPublisher: current.trustedPublisher ?? null,
                            at: Date.now()
                        }
                    }
                }
            );
        }
        return {
            ...user,
            role: accountRole(current.role),
            trustedPublisher: current.trustedPublisher === true,
            roleIds: ids,
            permissions: effective(ids)
        };
    }
}
