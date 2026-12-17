import { createHash, randomUUID } from 'node:crypto';

import type { ClientSession, Collection, MongoClient } from 'mongodb';

import type { ObjectStore } from '~/lib/assetStorage';
import { validWorkspacePath } from '~/lib/workspacePath';

import { entryId } from '../../../../../packages/sdk/discovery';
export type InitialCommit = (session: ClientSession, commit: string) => Promise<void>;
export type FileEntry = {
    path: string;
    hash: string;
    size: number;
    identity?: string;
    draft?: string;
    seed?: string;
    resolvedBy?: string;
    revision?: string;
};
export type Activity = {
    _id: string;
    at: Date;
    by: string;
    version: number;
    commit: string;
    path?: string;
};
export type Head = {
    moves?: { from: string; to: string }[];
    lastPush?: { by: string; commit: string; version: number };
    refName?: string;
    gitHidden?: boolean;
    _id: string;
    version: number;
    commit: string;
    pack: string;
    files: FileEntry[];
    dirty: boolean;
};
export type Access = { _id: string; project: string; email: string; expires: Date };
export type Stored = { _id: string; data: string };
export type WorkspaceDB = {
    client: MongoClient;
    activity?: Collection<Activity>;
    heads: Collection<Head>;
    objects: Collection<Stored>;
    access: Collection<Access>;
};
export class WorkspaceError extends Error {
    constructor(
        message: string,
        readonly status = 400
    ) {
        super(message);
    }
}
export const conflict = () => new WorkspaceError('Workspace changed. Refresh before saving.', 409);
export const digest = (bytes: Uint8Array | string) =>
    createHash('sha256').update(bytes).digest('hex');
export function checkPath(path: string) {
    if (!validWorkspacePath(path))
        throw new WorkspaceError('Use a relative source path without reserved filenames');
    return path;
}
export const assetLimit = 8_000_000;
export const editorLimit = 256_000;
function fileLimit(path: string) {
    return path.startsWith('assets/')
        ? assetLimit
        : /^vendor\/[-a-zA-Z0-9_]+\.js$/.test(path)
          ? 1_500_000
          : editorLimit;
}
export function validateTree(files: FileEntry[]) {
    if (
        files.length > 200 ||
        files.reduce((n, f) => n + (f.path.startsWith('assets/') ? 0 : f.size), 0) > 2_000_000 ||
        files.reduce((n, f) => n + f.size, 0) > 9_000_000 ||
        files.some((f) => f.size > fileLimit(f.path)) ||
        JSON.stringify(files).length > 6000000
    )
        throw new WorkspaceError('Source workspace exceeds its limit', 413);
    const seen = new Set<string>();
    for (const { path } of files) {
        const key = checkPath(path).toLowerCase();
        if (
            seen.has(key) ||
            [...seen].some((p) => p.startsWith(key + '/') || key.startsWith(p + '/'))
        )
            throw new WorkspaceError('Conflicting file paths');
        seen.add(key);
    }
}
const majority = { writeConcern: { w: 'majority' as const } };
export function repository(
    db: WorkspaceDB,
    storage: ObjectStore | null,
    id: string,
    branch?: string
) {
    if (branch && !/^[a-f0-9]{32}$/.test(branch)) throw new WorkspaceError('Invalid source branch');
    const headId = branch ? id + ':' + branch : id;
    if (!/^[a-f0-9]{24}$/.test(id)) throw new WorkspaceError('Invalid project');
    async function put(data: Uint8Array) {
        const hash = digest(data);
        const key = 'workspaces/' + id + '/objects/' + hash;
        if (data.length > 10000000) throw new WorkspaceError('Object exceeds 10 MB', 413);
        if (storage) await storage.put(key, new Blob([new Uint8Array(data)]));
        else
            await db.objects.updateOne(
                { _id: key },
                { $setOnInsert: { data: Buffer.from(data).toString('base64') } },
                { upsert: true, ...majority }
            );
        return hash;
    }
    async function read(hash: string) {
        const key = 'workspaces/' + id + '/objects/' + hash;
        const bytes = storage
            ? Buffer.from(await (await storage.read(key)).arrayBuffer())
            : Buffer.from((await db.objects.findOne({ _id: key }))?.data ?? '', 'base64');
        if (digest(bytes) !== hash) throw new WorkspaceError('Workspace object unavailable', 503);
        return bytes;
    }
    async function entry(path: string, text: string): Promise<FileEntry> {
        checkPath(path);
        const data = Buffer.from(text);
        if (data.length > fileLimit(path) || text.includes('\0') || data.toString() !== text)
            throw new WorkspaceError('Use UTF-8 and respect the workspace file size limit');
        const identity = entryId(text);
        return {
            path,
            hash: await put(data),
            size: data.length,
            ...(identity ? { identity } : {})
        };
    }
    async function head() {
        const found = await db.heads.findOne(
            { _id: headId },
            { readConcern: { level: 'majority' } }
        );
        return (
            found ??
            ({ _id: headId, version: 0, files: [], dirty: false, pack: '', commit: '' } as Head)
        );
    }
    async function activity(before: number) {
        if (!db.activity) return [];
        return db.activity
            .find({ _id: { $gt: headId + '/', $lt: eventKey(headId, before) } })
            .sort({ _id: -1 })
            .limit(30)
            .toArray();
    }
    function eventKey(source: string, version: number) {
        return source + '/' + String(version).padStart(16, '0');
    }
    async function record(
        next: Head,
        by: string,
        path: string | undefined,
        session: ClientSession
    ) {
        if (!db.activity) throw Error('Missing workspace activity storage');
        await db.activity.insertOne(
            {
                _id: eventKey(next._id, next.version),
                at: new Date(),
                by,
                version: next.version,
                commit: next.commit,
                path
            },
            { session }
        );
    }
    async function save(
        base: Head,
        patch: Partial<Pick<Head, 'files' | 'pack' | 'commit' | 'dirty' | 'lastPush' | 'moves'>>,
        initialize?: InitialCommit,
        resolution?: { by: string; path: string }
    ) {
        const next = { ...base, ...patch, version: base.version + 1 };
        validateTree(next.files);
        try {
            if (initialize) {
                // Serialize the first clone with createNamed. A first push to
                // main or an editor draft races on the same versioned head.
                if (branch || base.version || !next.commit) throw conflict();
                return await db.client.withSession((session) =>
                    session.withTransaction(
                        async () => {
                            await db.heads.updateOne(
                                { _id: id + '#refs' },
                                { $inc: { version: 1 } },
                                { session, upsert: true }
                            );
                            if (
                                await db.heads.findOne(
                                    { _id: { $regex: '^' + id + '(?::|$)' } },
                                    { session, projection: { _id: 1 } }
                                )
                            )
                                throw conflict();
                            await db.heads.insertOne(next, { session });
                            await initialize(session, next.commit);
                            return next;
                        },
                        { ...majority, readConcern: { level: 'snapshot' } }
                    )
                );
            }
            const by = resolution?.by ?? patch.lastPush?.by;
            if (by) {
                return await db.client.withSession((session) =>
                    session.withTransaction(
                        async () => {
                            const result = await db.heads.replaceOne(
                                { _id: headId, version: base.version },
                                next,
                                { session, upsert: base.version === 0 }
                            );
                            if (!result.matchedCount && !result.upsertedCount) throw conflict();
                            await record(next, by, resolution?.path, session);
                            return next;
                        },
                        { ...majority, readConcern: { level: 'snapshot' } }
                    )
                );
            }
            const result = await db.heads.replaceOne({ _id: headId, version: base.version }, next, {
                upsert: base.version === 0,
                ...majority
            });
            if (!result.matchedCount && !result.upsertedCount) throw conflict();
            return next;
        } catch (e) {
            if ((e as { code: number }).code === 11000) throw conflict();
            throw e;
        }
    }
    function at(key?: string): Repository {
        return repository(db, storage, id, key);
    }
    async function refs() {
        const rows = await db.heads
            .find(
                { _id: { $regex: '^' + id + '(?::[a-f0-9]{32})?$' } },
                {
                    projection: {
                        _id: 1,
                        commit: 1,
                        pack: 1,
                        version: 1,
                        dirty: 1,
                        refName: 1,
                        gitHidden: 1
                    },
                    readConcern: { level: 'majority' }
                }
            )
            .toArray();
        return rows.map((row) => {
            const key = row._id === id ? undefined : row._id.slice(25);
            return {
                key,
                gitHidden: row.gitHidden,
                name: row.refName ?? (key ? 'stage-' + key : 'main'),
                commit: row.commit,
                pack: row.pack,
                version: row.version,
                dirty: row.dirty
            };
        });
    }
    // The namespace counter serializes concurrent foo and foo/bar creations.
    // Existing heads still use independent compare-and-swap writes.
    async function createNamed(
        name: string,
        patch: Pick<Head, 'files' | 'commit' | 'pack' | 'lastPush'>
    ) {
        validateTree(patch.files);
        const key = randomUUID().replaceAll('-', '');
        const created: Head = {
            _id: id + ':' + key,
            version: 1,
            dirty: false,
            refName: name,
            files: patch.files,
            commit: patch.commit,
            pack: patch.pack,
            lastPush: patch.lastPush
        };
        await db.client.withSession((session) =>
            session.withTransaction(
                async () => {
                    await reserveRef(name, session);
                    await db.heads.insertOne(created, { session });
                    if (created.lastPush)
                        await record(created, created.lastPush.by, undefined, session);
                },
                { ...majority, readConcern: { level: 'snapshot' } }
            )
        );
        return created;
    }
    async function reserveRef(name: string, session: ClientSession, exclude?: string) {
        await db.heads.updateOne(
            { _id: id + '#refs' },
            { $inc: { version: 1 } },
            { session, upsert: true }
        );
        const names = await db.heads
            .find(
                { _id: { $regex: '^' + id + ':' }, refName: { $exists: true } },
                { session, projection: { refName: 1 } }
            )
            .toArray();
        if (!exclude && names.length >= 128)
            throw new WorkspaceError('Project branch limit reached', 409);
        const normalized = name.toLowerCase();
        for (const row of names) {
            if (row._id === exclude) continue;
            const n = row.refName!.toLowerCase();
            if (
                n === normalized ||
                n.startsWith(normalized + '/') ||
                normalized.startsWith(n + '/')
            )
                throw new WorkspaceError('Conflicting branch name', 409);
        }
    }
    async function changeRef(
        base: Head,
        change: { name: string } | { hidden: boolean },
        session: ClientSession
    ) {
        if (!branch || !base.refName || base._id !== headId)
            throw new WorkspaceError('Main and stage refs are protected', 409);
        const name = 'name' in change ? change.name : base.refName;
        await reserveRef(name, session, headId);
        const next = {
            ...base,
            refName: name,
            ...('hidden' in change ? { gitHidden: change.hidden } : {}),
            version: base.version + 1
        };
        const result = await db.heads.replaceOne(
            { _id: headId, version: base.version, refName: base.refName },
            next,
            { session }
        );
        if (!result.matchedCount) throw conflict();
        return next;
    }
    async function source(files: FileEntry[]) {
        const tree = new Map<string, string>();
        for (let i = 0; i < files.length; i += 8)
            await Promise.all(
                files
                    .slice(i, i + 8)
                    .map(async (f) => tree.set(f.path, (await read(f.hash)).toString()))
            );
        return tree;
    }
    return {
        id,
        branch,
        head,
        activity,
        save,
        put,
        read,
        entry,
        source,
        refs,
        createNamed,
        changeRef,
        at
    };
}
export type Repository = ReturnType<typeof repository>;
