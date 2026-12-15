import '@tanstack/react-start/server-only';
import { collections } from './collections';

const LAST_SEEN_THROTTLE_MS = Math.max(
    10_000,
    Number(process.env.USER_LAST_SEEN_THROTTLE_MS ?? 60_000)
);
const LAST_SEEN_CACHE_TTL_MS = Math.max(LAST_SEEN_THROTTLE_MS * 5, 10 * 60_000);

type LastSeenCacheEntry = {
    writtenAtMs: number;
    timer?: ReturnType<typeof setTimeout>;
    lastTouchedAtMs: number;
};

const _hmr = ((globalThis as any).__HTTP_USER_LAST_SEEN__ as
    | { byEmail: Map<string, LastSeenCacheEntry> }
    | undefined) ?? { byEmail: new Map<string, LastSeenCacheEntry>() };
(globalThis as any).__HTTP_USER_LAST_SEEN__ = _hmr;

function normalizeEmail(email: string | null | undefined): string | null {
    if (typeof email !== 'string') return null;
    const normalized = email.trim().toLowerCase();
    return normalized.length > 0 ? normalized : null;
}

function cleanupExpiredEntries(nowMs: number) {
    for (const [email, entry] of _hmr.byEmail) {
        if (nowMs - entry.lastTouchedAtMs > LAST_SEEN_CACHE_TTL_MS) {
            _hmr.byEmail.delete(email);
        }
    }
}

// Pacer's UI bookkeeping schedules another timer after execution. Keep
// the server's leading write and trailing update explicitly drainable.
const writes = new Set<Promise<unknown>>();
function persist(email: string, entry: LastSeenCacheEntry) {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.writtenAtMs = Date.now();
    const write = collections.users
        .updateOne({ email }, { $max: { lastSeen: new Date(entry.lastTouchedAtMs) } })
        .catch((error) => console.error('[Auth] Failed to update user lastSeen', { email, error }));
    writes.add(write);
    void write.finally(() => writes.delete(write));
}

export async function flushLastSeen() {
    for (const [email, entry] of _hmr.byEmail) if (entry.timer) persist(email, entry);
    _hmr.byEmail.clear();
    await Promise.all(writes);
}

export function touchUserLastSeenThrottled(email: string | null | undefined): void {
    const key = normalizeEmail(email);
    if (!key) return;
    const now = Date.now();
    cleanupExpiredEntries(now);
    const entry: LastSeenCacheEntry = _hmr.byEmail.get(key) ?? {
        writtenAtMs: 0,
        lastTouchedAtMs: now
    };
    _hmr.byEmail.set(key, entry);
    entry.lastTouchedAtMs = now;
    const delay = entry.writtenAtMs + LAST_SEEN_THROTTLE_MS - now;
    if (!(delay > 0)) persist(key, entry);
    else entry.timer ??= setTimeout(() => persist(key, entry), delay).unref();
}
