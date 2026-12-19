import '@tanstack/react-start/server-only';
import type { Db } from 'mongodb';

import type { UserDocument } from '../documents';
import {
    NEW_ACCOUNT_ROLE,
    accountRole,
    accountRoles,
    effective,
    type Account
} from '../permissions';

/** Stored roles that decision 107 retired; `migrate` rewrites them as User. */
const RETIRED_ROLES = ['viewer', 'editor'];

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
        let changed = await this.retireRoles();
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
    /**
     * Decision 107: the platform Viewer is gone and User replaces Editor, so a stored `viewer` or
     * `editor` becomes `user`. What they may do in a project stays with their project role.
     */
    private async retireRoles() {
        let changed = 0;
        for await (const u of this.users.find(
            { role: { $in: RETIRED_ROLES } },
            { projection: { role: 1, trustedPublisher: 1, permissionsVersion: 1 } }
        )) {
            const next = { ...u, role: NEW_ACCOUNT_ROLE };
            const result = await this.users.updateOne(
                { _id: u._id, role: u.role },
                {
                    $set: {
                        role: NEW_ACCOUNT_ROLE,
                        ...(u.permissionsVersion ? { roleIds: assigned(next) } : {})
                    }
                },
                { writeConcern: { w: 'majority' } }
            );
            changed += result.modifiedCount;
        }
        if (changed)
            await this.state.updateOne(
                { _id: 'global' },
                { $inc: { revision: 1 } },
                { upsert: true }
            );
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
