import { randomUUID } from 'node:crypto';

import type { ClientSession, Collection, MongoClient } from 'mongodb';

type Scope = 'project' | 'wall';
type Item = { name: string; key: string; version: string; value: unknown };
export type Partition = { _id: string; revision: string; data: string };
export type StorageDB = { client: MongoClient; partitions: Collection<Partition> };
export class StoreConflict extends Error {}

// Keep a bounded snapshot per project and optional wall. Only the host resolves IDs.
export async function openStorage(
    { client, partitions }: StorageDB,
    project: string,
    wall?: string
) {
    const scopes = new Map<Scope, string>([['project', JSON.stringify([project])]]);
    if (wall !== undefined) scopes.set('wall', JSON.stringify([project, wall]));
    const docs = await partitions
        .find({ _id: { $in: [...scopes.values()] } }, { readConcern: { level: 'majority' } })
        .toArray();
    const snapshot = [...scopes].flatMap(([scope, id]) => {
        const items: Item[] = JSON.parse(docs.find((d) => d._id === id)?.data ?? '[]');
        return items.map((item) => ({ ...item, scope }));
    });

    function prepare(output: unknown) {
        if (
            !output ||
            typeof output !== 'object' ||
            !('changes' in output) ||
            !Array.isArray(output.changes) ||
            output.changes.length > 32
        )
            throw Error('Invalid store response');
        const records = snapshot.slice();
        const changed = new Map<string, Partition>();
        const seen = new Set<string>();
        for (const change of output.changes) {
            const { scope, name, key, expected, remove, value } = change;
            const id = scopes.get(scope);
            if (
                !id ||
                typeof name !== 'string' ||
                !/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(name) ||
                typeof key !== 'string' ||
                !key.length ||
                key.length > 128 ||
                (remove !== true && value === undefined)
            )
                throw Error('Invalid record');
            const address = JSON.stringify([scope, name, key]);
            if (seen.has(address)) throw Error('Duplicate store change');
            seen.add(address);
            const index = records.findIndex(
                (r) => r.scope === scope && r.name === name && r.key === key
            );
            if ((records[index]?.version ?? null) !== expected)
                throw Error('Invalid record version');
            if (index >= 0) records.splice(index, 1);
            if (remove !== true) records.push({ scope, name, key, value, version: randomUUID() });
            changed.set(id, { _id: id, revision: randomUUID(), data: '' });
        }
        for (const [scope, id] of scopes) {
            const doc = changed.get(id);
            if (!doc) continue;
            const items = records
                .filter((r) => r.scope === scope)
                .map(({ name, key, value, version }) => ({ name, key, value, version }));
            doc.data = JSON.stringify(items);
            if (items.length > 256 || Buffer.byteLength(doc.data) > 65536)
                throw Error('Store capacity exceeded');
        }
        return {
            result: 'result' in output ? output.result : null,
            async save(this: void, checkpoint: (session?: ClientSession) => Promise<boolean>) {
                if (!changed.size) return checkpoint();
                // Never run user code inside a retryable transaction. A failed fence aborts every write.
                return client.withSession((session) =>
                    session.withTransaction(
                        async () => {
                            if (!(await checkpoint(session))) return false;
                            for (const doc of changed.values()) {
                                const previous = docs.find((d) => d._id === doc._id);
                                try {
                                    const saved = await partitions.replaceOne(
                                        { _id: doc._id, revision: previous?.revision ?? '' },
                                        doc,
                                        { upsert: !previous, session }
                                    );
                                    if (!saved.matchedCount && !saved.upsertedCount)
                                        throw new StoreConflict();
                                } catch (e) {
                                    if ((e as { code?: number }).code === 11000)
                                        throw new StoreConflict();
                                    throw e;
                                }
                            }
                            return true;
                        },
                        { writeConcern: { w: 'majority' }, readConcern: { level: 'snapshot' } }
                    )
                );
            }
        };
    }
    return { records: snapshot, prepare };
}
