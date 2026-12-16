import type { CommitDocument } from '@repo/db/documents';

import { captureScopeRevision, KeyedSerialQueue, markScopePersisted } from '~/lib/scopePersistence';
import { migrateLegacyLayer, type Layer, type ScopeState } from '~/lib/types';
import { dbCol } from '~/server/collections';

import {
    clearActiveVideosForScope,
    clearControllerTransientForScope,
    commitToScopeIds,
    editorsByScope,
    invalidateHydrateCache,
    lastPingSeen,
    peerCounts,
    peers,
    purgeScopeInterning,
    scopeCleanupTimers,
    scopedState,
    scopeLabel,
    scopeWatchers,
    wallPeersByScope,
    type ScopeId
} from './busState.state';
import { revokePortalTokensForScope } from './portalTokens';

const SCOPE_CLEANUP_GRACE_MS = 5 * 60 * 1000; // 5 minutes
const PING_TIMEOUT_MS = 60_000; // Force-close peers with no ping for 60s

// ── Scope GC scheduling ───────────────────────────────────────────────────────

// Garbage collection if no editors or walls are watching a scope
export function scheduleScopeCleanup(scopeId: ScopeId) {
    // Don't schedule if there are still editors or walls in this scope
    const editors = editorsByScope.get(scopeId);
    if (editors && editors.size > 0) return;
    const watchers = scopeWatchers.get(scopeId);
    if (watchers && watchers.size > 0) return;

    // Transient controller layers should not outlive active viewers.
    // Clear immediately when a scope becomes unobserved, even before full scope GC.
    clearControllerTransientForScope(scopeId);

    // Don't double-schedule
    if (scopeCleanupTimers.has(scopeId)) return;

    console.log(
        `[Bus] Scheduling scope cleanup for ${scopeLabel(scopeId)} in ${SCOPE_CLEANUP_GRACE_MS / 1000}s`
    );
    const timer = setTimeout(() => {
        scopeCleanupTimers.delete(scopeId);
        void executeScopeCleanup(scopeId);
    }, SCOPE_CLEANUP_GRACE_MS);
    scopeCleanupTimers.set(scopeId, timer);
}

/** Cancel a pending scope cleanup (called when an editor joins or a wall binds). */
export function cancelScopeCleanup(scopeId: ScopeId) {
    const timer = scopeCleanupTimers.get(scopeId);
    if (timer) {
        clearTimeout(timer);
        scopeCleanupTimers.delete(scopeId);
        console.log(`[Bus] Cancelled scope cleanup for ${scopeLabel(scopeId)}`);
    }
}

/** Execute scope garbage collection: auto-save if dirty, then purge all state. */
export async function executeScopeCleanup(scopeId: ScopeId) {
    // Re-check: someone may have reconnected during the grace period
    const editors = editorsByScope.get(scopeId);
    if (editors && editors.size > 0) return;
    const watchers = scopeWatchers.get(scopeId);
    if (watchers && watchers.size > 0) return;

    const scope = scopedState.get(scopeId);
    if (!scope) {
        // Defensive cleanup for orphaned scope IDs (e.g. partial state after HMR).
        clearActiveVideosForScope(scopeId);
        clearControllerTransientForScope(scopeId);
        revokePortalTokensForScope(scopeId);

        editorsByScope.delete(scopeId);
        wallPeersByScope.delete(scopeId);
        scopeWatchers.delete(scopeId);

        purgeScopeInterning(scopeId);
        return;
    }

    console.log(`[Bus] Cleaning up scope ${scopeLabel(scopeId)}`);

    // Auto-save if dirty
    if (scope.dirty && !scope.retired) {
        const result = await saveScope(scopeId, 'Auto-save before scope cleanup', true);
        if (
            scopedState.get(scopeId) !== scope ||
            editorsByScope.get(scopeId)?.size ||
            scopeWatchers.get(scopeId)?.size
        )
            return;
        if (!scope.retired && (!result.success || scope.dirty)) {
            scheduleScopeCleanup(scopeId);
            return;
        }
    }

    // Purge active videos
    clearActiveVideosForScope(scopeId);
    clearControllerTransientForScope(scopeId);
    revokePortalTokensForScope(scopeId);

    // Purge scope state
    scopedState.delete(scopeId);

    const scopeIds = commitToScopeIds.get(scope.commitId);
    if (scopeIds) {
        scopeIds.delete(scopeId);
        if (scopeIds.size === 0) commitToScopeIds.delete(scope.commitId);
    }

    purgeScopeInterning(scopeId);

    // Purge broadcast indexes (should already be empty, but ensure)
    editorsByScope.delete(scopeId);
    wallPeersByScope.delete(scopeId);
    scopeWatchers.delete(scopeId);
}

// ── Ping tracking & peer reaping ─────────────────────────────────────────────

// Mark a peer as having pinged
export function touchPing(peerId: string) {
    lastPingSeen.set(peerId, Date.now());
}

// Reap zombie peers: force-close any peer that hasn't pinged in PING_TIMEOUT_MS.
// Gallery and controller peers are exempt (they don't run clock sync).
// Only editor and wall registration seeds lastPingSeen.
export function reapStalePeers(onStalePeer: (peerId: string) => void): number {
    const now = Date.now();
    const stalePeerIds = new Set<string>();
    for (const [peerId, entry] of peers) {
        // A transport can close without delivering a close hook. Check it even
        // after its ping timestamp has been removed by an earlier reap.
        if (!entry.peer.peers.has(entry.peer)) stalePeerIds.add(peerId);
    }
    for (const [peerId, lastSeen] of lastPingSeen) {
        if (now - lastSeen > PING_TIMEOUT_MS) stalePeerIds.add(peerId);
    }

    let reaped = 0;
    for (const peerId of stalePeerIds) {
        const entry = peers.get(peerId);
        if (entry) {
            const lastSeen = lastPingSeen.get(peerId);
            const reason =
                lastSeen === undefined || entry.peer.peers.has(entry.peer) === false
                    ? 'transport closed'
                    : `last ping ${Math.round((now - lastSeen) / 1000)}s ago`;
            console.log(`[Bus] Reaping stale peer ${peerId} (${entry.meta.specimen}, ${reason})`);
            try {
                entry.peer.close();
            } catch {
                // Already closed
            }
            // An already-closed transport may never invoke its close hook.
            onStalePeer(peerId);
        }
        lastPingSeen.delete(peerId);
        reaped++;
    }
    return reaped;
}

export function logPeerCounts() {
    console.log(
        `[WS] Peers: ${peerCounts.editor} editors, ${peerCounts.wall} walls, ${peerCounts.controller} controllers, ${peerCounts.gallery} galleries`
    );
}

// ── DB seeding & persistence ──────────────────────────────────────────────────

/**
 * Auto-seed a scope from the DB commit when the scope is freshly created (empty).
 * Fetches the commit, finds the matching slide, and populates scope.layers.
 */
export async function seedScopeFromDb(scopeId: ScopeId): Promise<boolean> {
    const scope = scopedState.get(scopeId);
    if (!scope || scope.dirty || scope.layers.size > 0) return false;
    const revision = captureScopeRevision(scope);

    return runCommitPersistenceTask(scope.commitId, async () => {
        const commit = await dbCol.commits.findById(scope.commitId);
        if (!commit?.content?.slides) throw new Error('Commit unavailable during hydration');

        const slide = (commit.content.slides as Array<{ id: string; layers: any[] }>).find(
            (s) => s.id === scope.slideId
        );
        if (!slide) throw new Error('Slide unavailable during hydration');
        if (
            !slide.layers?.length ||
            scopedState.get(scopeId) !== scope ||
            scope.dirty ||
            scope.layers.size ||
            captureScopeRevision(scope) !== revision
        )
            return false;

        for (const layer of slide.layers) {
            if (typeof layer?.numericId === 'number') {
                scope.layers.set(layer.numericId, migrateLegacyLayer(layer) as Layer);
            }
        }
        scope.dirty = false;
        invalidateHydrateCache(scopeId);
        return true;
    });
}

// DB snapshotting
export async function buildSlidesSnapshot(
    scope: ScopeState,
    headCommitId: string | null,
    checkpoint?: Map<ScopeState, number>
): Promise<Array<{ id: string; order: number; name: string; layers: Layer[] }>> {
    let existingSlides: Array<{ id: string; order: number; name: string; layers: Layer[] }> = [];

    if (headCommitId) {
        const headCommit = await dbCol.commits.findById(headCommitId);
        if (!headCommit?.content?.slides) throw new Error('HEAD commit not found');
        existingSlides = headCommit.content.slides.map((s, i) => ({
            ...s,
            name: s.name ?? `Slide ${i + 1}`,
            layers: s.layers as Layer[]
        }));
    }

    if (!existingSlides.some((s) => s.id === scope.slideId))
        throw new Error('Slide no longer exists');
    const live = new Map([[scope.slideId, scope]]);
    if (checkpoint) {
        for (const other of scopedState.values()) {
            if (other.commitId === headCommitId && other.dirty && other !== scope)
                live.set(other.slideId, other);
        }
    }
    return existingSlides.map((slide) => {
        const source = live.get(slide.id);
        if (!source) return slide;
        checkpoint?.set(source, captureScopeRevision(source));
        return { ...slide, layers: structuredClone(Array.from(source.layers.values())) };
    });
}

/**
 * Serializes commit writes.
 *
 * Keyed by commit, not by scope. Several scopes — one per slide — share a
 * commit document, and every write rewrites the whole slides array from a fresh
 * read. Two scopes of the same commit saving concurrently would each read, then
 * each write, and the later write would clobber the earlier one's slide.
 */
const commitWriteQueue = new KeyedSerialQueue<string>();

/** Run a task that rewrites a commit document, serialized against all others. */
export function runCommitPersistenceTask<Result>(
    commitId: string,
    task: () => Promise<Result>
): Promise<Result> {
    return commitWriteQueue.run(commitId, task);
}

export async function saveScope(
    scopeId: ScopeId,
    message: string,
    isAutoSave: boolean,
    authorEmail?: string | null
): Promise<{ success: boolean; commitId?: string; error?: string }> {
    const scope = scopedState.get(scopeId);
    if (!scope) return { success: false, error: 'Scope not found' };

    // The head commit is resolved inside the write. When the scope has none yet,
    // fall back to the project so we still serialize, just more coarsely.
    const key = scope.commitId || `project:${scope.projectId}`;
    return commitWriteQueue.run(key, () =>
        writeScope(scopeId, scope, message, isAutoSave, authorEmail)
    );
}

async function writeScope(
    scopeId: ScopeId,
    scope: ScopeState,
    message: string,
    isAutoSave: boolean,
    authorEmail?: string | null
): Promise<{ success: boolean; commitId?: string; error?: string }> {
    // Captured before the snapshot is read, so a mutation arriving afterwards is
    // never mistaken for one this write included.
    if (scope.retired) return { success: false, error: 'Slide deleted' };
    const persistedRevision = captureScopeRevision(scope);

    try {
        // Resolve the mutable HEAD commit ID — prefer scope.commitId, fall back to project lookup
        let headId: string;
        if (scope.commitId) {
            headId = scope.commitId;
        } else {
            const project = await dbCol.projects.findById(scope.projectId);
            const stage = project?.stages.find(({ id }) => id === project.defaultStageId);
            if (!stage?.headCommitId) return { success: false, error: 'No HEAD commit' };
            headId = stage.headCommitId;
        }

        const checkpoint = isAutoSave ? undefined : new Map<ScopeState, number>();
        const updatedSlides = await buildSlidesSnapshot(scope, headId, checkpoint);

        if (isAutoSave) {
            // Update the mutable HEAD in place
            const updated = await dbCol.commits.update(headId, {
                message,
                content: { slides: updatedSlides as CommitDocument['content']['slides'] }
            });

            if (!updated) throw new Error('HEAD commit not found');
            markScopePersisted(scope, persistedRevision);
            return { success: true };
        }

        // Manual save: create an immutable snapshot and persist the same working copy.
        // Preserve HEAD's current parentId chain on the snapshot
        const currentHead = await dbCol.commits.findById(headId);
        if (!currentHead) return { success: false, error: 'HEAD commit not found' };
        const snapshot = await dbCol.commits.insert({
            projectId: scope.projectId,
            stageId: currentHead.stageId,
            parentId: currentHead.parentId ?? null,
            authorEmail:
                typeof authorEmail === 'string' && authorEmail.trim().length > 0
                    ? authorEmail.trim()
                    : null,
            message,
            content: { slides: updatedSlides },
            isAutoSave: false,
            isMutableHead: false
        });

        // Reloads seed from HEAD, not its parent snapshot. Update both its layers
        // and snapshot pointer before clearing dirty, otherwise autosave skips
        // the new content and a fresh scope restores the old map/layer values.
        await dbCol.commits.saveHeadSnapshot(headId, snapshot.id, updatedSlides);

        for (const [saved, revision] of checkpoint ?? []) markScopePersisted(saved, revision);
        return { success: true, commitId: snapshot.id };
    } catch (err) {
        console.error(`[Bus] saveScope failed for ${scopeLabel(scopeId)}:`, err);
        return { success: false, error: String(err) };
    }
}

/**
 * Persist a scope right away rather than waiting for the autosave tick.
 *
 * A newly created layer lives only in memory until autosave runs, up to 30s
 * later. Anything that reads the layer straight from the commit — the Yjs text
 * session does — fails for that whole window. Creating a layer therefore has to
 * make it durable immediately.
 *
 * Fire-and-forget: the caller is a message handler and must not block on I/O.
 */
export function persistScopeNow(
    scopeId: ScopeId,
    reason: string,
    onSettled?: (result: { success: boolean; error?: string }) => void
): void {
    void saveScope(scopeId, reason, true)
        .then((result) => {
            if (!result.success) {
                console.error(
                    `[Bus] Immediate persist failed for ${scopeLabel(scopeId)}: ${result.error}`
                );
            }
            // The originating peer may have disconnected while the write was in
            // flight; reporting to a closed socket must not reject this chain.
            try {
                onSettled?.(result);
            } catch (err) {
                console.error(
                    `[Bus] Persist acknowledgement failed for ${scopeLabel(scopeId)}:`,
                    err
                );
            }
        })
        .catch((err) => {
            console.error(`[Bus] Immediate persist threw for ${scopeLabel(scopeId)}:`, err);
        });
}

/**
 * Persist slide metadata (id, order, name) to the commit document.
 * Only updates metadata fields — never touches layers.
 */
export async function persistSlideMetadata(
    commitId: string,
    slides: Array<{ id: string; order: number; name: string }>,
    createSlideId?: string | string[]
): Promise<boolean> {
    return runCommitPersistenceTask(commitId, async () => {
        try {
            const commit = await dbCol.commits.findById(commitId);
            if (!commit?.content?.slides) return false;

            const existingSlides: Array<{
                id: string;
                order: number;
                name?: string;
                layers: unknown[];
            }> = commit.content.slides;

            // Build a lookup of new metadata by slide id
            const metaById = new Map(slides.map((s) => [s.id, s]));
            if (metaById.size !== slides.length) return false;
            const additions = new Set(
                Array.isArray(createSlideId) ? createSlideId : [createSlideId]
            );

            // Update existing slides' metadata, preserve layers
            const updatedSlides = existingSlides.map((s) => {
                const meta = metaById.get(s.id);
                if (meta) {
                    return { ...s, order: meta.order, name: meta.name };
                }
                return s;
            });

            // Add any new slides that don't exist yet (empty layers)
            const existingSlideIds = new Set(existingSlides.map((s) => s.id));
            for (const meta of slides) {
                if (!existingSlideIds.has(meta.id)) {
                    if (!additions.has(meta.id)) return false;
                    updatedSlides.push({
                        id: meta.id,
                        order: meta.order,
                        name: meta.name,
                        layers: []
                    });
                }
            }

            // Sort by order
            updatedSlides.sort((a, b) => a.order - b.order);

            await dbCol.commits.updateSlides(
                commitId,
                updatedSlides as CommitDocument['content']['slides']
            );

            return true;
        } catch (err) {
            console.error(`[Bus] persistSlideMetadata failed for commit ${commitId}:`, err);
            return false;
        }
    });
}
