import type { DraftVault, SealedDraft } from './draftVault';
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
export type StoredDraft = LocalDraft & { updated: number; record: SealedDraft };
const week = 7 * 24 * 60 * 60 * 1000;
const table = 'drafts';
const version = 3; // v3 encrypts v2 records lazily after the owner signs in.
let connection: Promise<IDBDatabase> | undefined;
function database() {
    if (connection) return connection;
    connection = new Promise<IDBDatabase>((resolve, reject) => {
        let blocked = false;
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
        opening.onblocked = () => {
            blocked = true;
            reject(Error('Close older Studio tabs so local recovery can upgrade.'));
        };
        opening.onsuccess = () => {
            const db = opening.result;
            if (blocked) {
                db.close();
                connection = undefined;
                return;
            }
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
// Encryption completes asynchronously. Order writes and acknowledgements so
// an earlier encryption cannot resurrect a draft after its save was confirmed.
const pending = new Map<string, Promise<unknown>>();
function enqueue<T>(key: string, work: () => Promise<T>) {
    const previous = pending.get(key);
    const next = previous ? previous.then(work, work) : work();
    pending.set(key, next);
    const done = () => {
        if (pending.get(key) === next) pending.delete(key);
    };
    void next.then(done, done);
    return next;
}
function payload({ path, before, local, result, target }: LocalDraft) {
    return { path, before, local, result, target };
}
function seal(vault: DraftVault, draft: LocalDraft, updated: number) {
    return vault.seal(
        { key: draft.key, scope: draft.scope, updated, expires: updated + week },
        payload(draft)
    );
}
export function keepDraft(vault: DraftVault, draft: LocalDraft) {
    const updated = Date.now();
    return enqueue(draft.key, async () => {
        const encrypted = await seal(vault, draft, updated);
        await transact((store) => store.put(encrypted));
    });
}
export function clearDraft(key: string) {
    return enqueue(key, () => transact((store) => store.delete(key)));
}

type Legacy = LocalDraft & { v: 2; updated: number; expires: number };
function matches(current: Legacy | SealedDraft | undefined, prior: Legacy | SealedDraft) {
    if (
        !current ||
        current.key !== prior.key ||
        current.v !== prior.v ||
        current.scope !== prior.scope ||
        current.updated !== prior.updated ||
        current.expires !== prior.expires
    )
        return false;
    if (current.v === 2 && prior.v === 2)
        return JSON.stringify(payload(current)) === JSON.stringify(payload(prior));
    return (
        current.v === 3 &&
        prior.v === 3 &&
        current.generation === prior.generation &&
        current.iv.length === prior.iv.length &&
        prior.iv.every((b, i) => current.iv[i] === b)
    );
}
// Crypto must finish before starting the IndexedDB transaction. Compare the
// original record again under the write lock, including across browser tabs.
async function replace(prior: Legacy | SealedDraft, next?: SealedDraft) {
    let exchanged = false;
    await transact((store) => {
        const request = store.get(prior.key);
        request.onsuccess = () => {
            if (!matches(request.result, prior)) return;
            if (next?.key === prior.key) store.put(next);
            else {
                if (next) store.add(next);
                store.delete(prior.key);
            }
            exchanged = true;
        };
        return request;
    });
    return exchanged;
}
export async function claimCopy(vault: DraftVault, copy: StoredDraft, destination?: string) {
    if (!vault.available || copy.scope !== vault.scope || copy.record.expires <= Date.now())
        throw Error('Recovery locked or expired.');
    const next = destination
        ? await seal(vault, { ...copy, key: destination }, copy.updated)
        : undefined;
    if (!(await replace(copy.record, next)))
        throw Error(
            'This local copy changed or is already in use. Refresh the list before trying again.'
        );
}
function valid(data: unknown): data is LocalDraft {
    if (!data || typeof data !== 'object') return false;
    const r = data as LocalDraft;
    return (
        typeof r.path === 'string' &&
        validWorkspacePath(r.path) &&
        (r.target === undefined ||
            (typeof r.target === 'string' && validWorkspacePath(r.target))) &&
        typeof r.before === 'string' &&
        typeof r.local === 'string' &&
        (r.result === undefined || typeof r.result === 'string')
    );
}
export async function localCopies(vault: DraftVault) {
    const now = Date.now();
    const rows: (Legacy | SealedDraft)[] = await transact((store) => {
        store.index('expires').openCursor(IDBKeyRange.upperBound(now)).onsuccess = (event) => {
            const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result;
            if (cursor) {
                cursor.delete();
                cursor.continue();
            }
        };
        return store.index('scope').getAll(vault.scope);
    });
    const locks = await navigator.locks?.query().catch(() => undefined);
    const copies: StoredDraft[] = [];
    let locked = 0;
    for (const row of rows) {
        if (
            row.expires <= now ||
            locks?.held?.some((lock) => lock.name === 'vizzy-draft:' + row.key)
        )
            continue;
        try {
            if (
                !Number.isSafeInteger(row.updated) ||
                row.expires !== row.updated + week ||
                typeof row.key !== 'string'
            )
                throw Error('Invalid metadata');
            const data = row.v === 2 ? row : await vault.open(row);
            if (!valid(data)) throw Error('Invalid draft');
            const draft = { ...payload(data), key: row.key, scope: vault.scope };
            let record: SealedDraft;
            if (row.v === 2 || row.generation !== vault.generation) {
                record = await seal(vault, draft, row.updated);
                const verified = await vault.open(record);
                if (
                    !valid(verified) ||
                    JSON.stringify(payload(verified)) !== JSON.stringify(payload(draft))
                )
                    throw Error('Verification failed');
                if (!(await replace(row, record))) continue;
            } else record = row;
            copies.push({ ...draft, updated: row.updated, record });
        } catch {
            locked++;
        }
    }
    return { copies: copies.sort((a, b) => b.updated - a.updated), locked };
}
export function markOpen(key: string) {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
        release = resolve;
    });
    void navigator.locks?.request('vizzy-draft:' + key, () => held).catch(() => {});
    return () => release();
}
