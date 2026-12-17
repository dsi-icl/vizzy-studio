import { validWorkspacePath } from './workspacePath';

export type LocalDraft = {
    key: string;
    scope: string;
    path: string;
    before: string;
    local: string;
    result?: string;
    target?: string;
};
export type StoredDraft = LocalDraft & { v: 2; updated: number; expires: number };
const week = 7 * 24 * 60 * 60 * 1000;
const table = 'drafts';
const version = 2;
let connection: Promise<IDBDatabase> | undefined;
function database() {
    if (connection) return connection;
    connection = new Promise<IDBDatabase>((resolve, reject) => {
        const opening = indexedDB.open('vizzy-code-recovery', version);
        opening.onupgradeneeded = (event) => {
            const db = opening.result;
            // All schema steps share the browser's atomic upgrade transaction.
            if (event.oldVersion < 1) {
                const store = db.createObjectStore(table, { keyPath: 'key' });
                store.createIndex('scope', 'scope');
            }
            if (event.oldVersion < 2) {
                const store = opening.transaction!.objectStore(table);
                store.createIndex('expires', 'expires');
                const cursor = store.openCursor();
                cursor.onsuccess = () => {
                    const row = cursor.result;
                    if (!row) return;
                    if (row.value.v !== 1 || !Number.isFinite(row.value.updated)) {
                        opening.transaction!.abort();
                        return;
                    }
                    row.update({ ...row.value, v: 2, expires: row.value.updated + week });
                    row.continue();
                };
            }
        };
        opening.onerror = () => reject(opening.error);
        opening.onblocked = () =>
            reject(Error('Another tab is using an older version of draft recovery.'));
        opening.onsuccess = () => {
            const db = opening.result;
            db.onversionchange = () => {
                db.close();
                connection = undefined;
            };
            resolve(db);
        };
    });
    return connection;
}
async function transact<T>(run: (store: IDBObjectStore) => IDBRequest<T>) {
    const db = await database();
    return new Promise<T>((resolve, reject) => {
        const tx = db.transaction(table, 'readwrite');
        tx.onabort = () => reject(tx.error);
        const request = run(tx.objectStore(table));
        tx.oncomplete = () => resolve(request.result);
    });
}
export function keepDraft(draft: LocalDraft) {
    const updated = Date.now();
    return transact((store) =>
        store.put({ ...draft, updated, v: 2, expires: updated + week } satisfies StoredDraft)
    );
}
export function clearDraft(key: string) {
    return transact((store) => store.delete(key));
}
// Move instead of sharing a record key when two tabs opened the recovery list.
// A stale list cannot overwrite another tab's copy or resurrect a resolved edit.
export async function claimCopy(copy: StoredDraft, destination?: string) {
    const stored = await transact<StoredDraft | undefined>((store) => {
        const request = store.get(copy.key);
        request.onsuccess = () => {
            const current = request.result;
            if (
                !current ||
                current.scope !== copy.scope ||
                current.updated !== copy.updated ||
                current.v !== version
            ) {
                store.transaction.abort();
                return;
            }
            if (destination) store.add({ ...current, key: destination });
            store.delete(copy.key);
        };
        return request;
    }).catch(() => undefined);
    if (!stored)
        throw Error(
            'This local copy changed or is already in use. Refresh the list before trying again.'
        );
}
export async function localCopies(scope: string): Promise<StoredDraft[]> {
    const now = Date.now();
    const rows: StoredDraft[] = await transact((store) => {
        store.index('expires').openCursor(IDBKeyRange.upperBound(now)).onsuccess = (event) => {
            const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result;
            if (cursor) {
                cursor.delete();
                cursor.continue();
            }
        };
        return store.index('scope').getAll(scope);
    });
    const locks = await navigator.locks?.query().catch(() => undefined);
    return rows
        .filter(
            (r) =>
                r.v === version &&
                r.expires > now &&
                typeof r.path === 'string' &&
                validWorkspacePath(r.path) &&
                (!r.target || (typeof r.target === 'string' && validWorkspacePath(r.target))) &&
                typeof r.local === 'string' &&
                typeof r.before === 'string' &&
                (r.result === undefined || typeof r.result === 'string') &&
                !locks?.held?.some((lock) => lock.name === 'vizzy-draft:' + r.key)
        )
        .sort((a, b) => b.updated - a.updated);
}
export function markOpen(key: string) {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    void navigator.locks?.request('vizzy-draft:' + key, () => held).catch(() => {});
    return () => release();
}
