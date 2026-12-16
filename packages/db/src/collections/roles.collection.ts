import '@tanstack/react-start/server-only';
import { ObjectId, type Db } from 'mongodb';
import { z } from 'zod';

import type { UserDocument } from '../documents';
import {
    accountRoles,
    builtins,
    effective,
    permissions,
    type RoleDefinition,
    type Account
} from '../permissions';

type Role = Omit<RoleDefinition, 'id' | 'system'> & {
    _id: string;
    key: string;
    createdAt: number;
    updatedAt: number;
    updatedBy: string;
    _version: 1;
};
type Event = {
    _id: number;
    at: number;
    actor: string;
    target: string;
    action: string;
    before: string[];
    after: string[];
};
const roleId = z.string().uuid();
export const roleChange = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('role'),
        id: roleId.optional(),
        name: z.string().trim().min(1).max(64),
        description: z.string().trim().max(320),
        permissions: z.array(z.enum(permissions)).max(permissions.length),
        revision: z.number().int().nonnegative()
    }),
    z.object({
        kind: z.literal('assign'),
        user: z.string().min(1).max(256),
        roles: z.array(roleId).max(64)
    })
]);
const customIds = (u: UserDocument) =>
    (u.roleIds ?? []).filter((id) => !Object.hasOwn(builtins, id));
export const assigned = (u: UserDocument) => [...accountRoles(u), ...customIds(u)];
const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase();
const definition = (r: Role): RoleDefinition => ({
    id: r._id,
    name: r.name,
    description: r.description,
    permissions: r.permissions,
    revision: r.revision,
    system: false
});
export class RolesCollection {
    constructor(private readonly db: Db) {}
    private get roles() {
        return this.db.collection<Role>('roles');
    }
    private get users() {
        return this.db.collection<UserDocument>('user');
    }
    private get history() {
        return this.db.collection<Event>('roleHistory');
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
        await this.roles.createIndex({ key: 1 }, { unique: true });
        await this.state.updateOne(
            { _id: 'global' },
            { $setOnInsert: { revision: 0 } },
            { upsert: true }
        );
        let changed = 0;
        for await (const u of this.users.find(
            { permissionsVersion: { $exists: false } },
            { projection: { role: 1, trustedPublisher: 1, canManageSignage: 1 } }
        )) {
            const legacy = {
                role: u.role ?? null,
                trustedPublisher: u.trustedPublisher ?? null,
                canManageSignage: u.canManageSignage ?? null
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
                    canManageSignage: 1,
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
                            canManageSignage: current.canManageSignage ?? null,
                            at: Date.now()
                        }
                    }
                }
            );
        }
        const custom = customIds(current);
        const defs = custom.length
            ? (await this.roles.find({ _id: { $in: custom } }).toArray()).map(definition)
            : [];
        return {
            ...user,
            role: current.role ?? 'user',
            trustedPublisher: current.trustedPublisher === true,
            canManageSignage: current.canManageSignage === true,
            roleIds: ids,
            permissions: effective(ids, defs)
        };
    }
    async snapshot() {
        const revision = await this.revision();
        const [roles, users, events] = await Promise.all([
            this.roles.find().sort({ key: 1 }).toArray(),
            this.users
                .find(
                    {},
                    {
                        projection: {
                            email: 1,
                            role: 1,
                            trustedPublisher: 1,
                            canManageSignage: 1,
                            roleIds: 1
                        }
                    }
                )
                .sort({ email: 1 })
                .toArray(),
            this.history.find().sort({ _id: -1 }).limit(100).toArray()
        ]);
        const definitions: RoleDefinition[] = Object.entries(builtins).map(([id, r]) => ({
            id,
            name: r.name,
            description: 'Managed through Users',
            permissions: r.permissions,
            revision: 1,
            system: true
        }));
        return {
            revision,
            roles: definitions.concat(roles.map(definition)),
            users: users.map((u) => ({
                id: typeof u._id === 'string' ? 'string:' + u._id : String(u._id),
                email: u.email,
                roles: assigned(u)
            })),
            events
        };
    }
    async change(actor: string, expected: number, raw: z.infer<typeof roleChange>) {
        const input = roleChange.parse(raw);
        return this.db.client.withSession((session) =>
            session.withTransaction(
                async () => {
                    const advanced = await this.state.updateOne(
                        { _id: 'global', revision: expected },
                        { $inc: { revision: 1 } },
                        { session }
                    );
                    if (!advanced.modifiedCount)
                        throw Error('Roles changed. Refresh before saving.');
                    const at = Date.now();
                    const record = (
                        action: string,
                        target: string,
                        before: string[],
                        after: string[]
                    ) =>
                        this.history.insertOne(
                            { _id: expected + 1, actor, action, target, at, before, after },
                            { session }
                        );
                    if (input.kind === 'assign') {
                        const id = input.user.startsWith('string:')
                            ? input.user.slice(7)
                            : new ObjectId(input.user);
                        const u = await this.users.findOne({ _id: id as ObjectId }, { session });
                        if (!u || u.email === actor) throw Error('Choose another account');
                        const ids = [...new Set(input.roles)].sort();
                        if (
                            (await this.roles.countDocuments(
                                { _id: { $in: ids } },
                                { session }
                            )) !== ids.length
                        )
                            throw Error('Unknown role');
                        const roleIds = [...accountRoles(u), ...ids];
                        await this.users.updateOne(
                            { _id: u._id },
                            { $set: { roleIds, permissionsVersion: 1 } },
                            { session }
                        );
                        await record('assignment', u.email, assigned(u), roleIds);
                        return input.user;
                    }
                    const key = normalize(input.name);
                    if (Object.values(builtins).some((r) => normalize(r.name) === key))
                        throw Error('Reserved role name');
                    const previous = input.id
                        ? await this.roles.findOne({ _id: input.id }, { session })
                        : null;
                    if ((input.id && !previous) || (previous?.revision ?? 0) !== input.revision)
                        throw Error('Role changed. Refresh before saving.');
                    const next: Role = {
                        _id: input.id ?? crypto.randomUUID(),
                        _version: 1,
                        key,
                        name: input.name,
                        description: input.description,
                        permissions: [...new Set(input.permissions)],
                        createdAt: previous?.createdAt ?? at,
                        updatedAt: at,
                        updatedBy: actor,
                        revision: input.revision + 1
                    };
                    if (previous)
                        await this.roles.replaceOne({ _id: previous._id }, next, { session });
                    else await this.roles.insertOne(next, { session });
                    await record(
                        previous ? 'updated' : 'created',
                        next._id,
                        previous ? [previous.name, ...previous.permissions] : [],
                        [next.name, ...next.permissions]
                    );
                    return next._id;
                },
                { writeConcern: { w: 'majority' }, readConcern: { level: 'snapshot' } }
            )
        );
    }
}
