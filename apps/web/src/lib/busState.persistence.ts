import { attachCanvas, canvasFor, projectCanvas } from '~/server/yjs/canvasBridge';
import { discardSlideConflict, recordSlides, replaySlides } from '~/server/yjs/slideHistory';
import { editIndex } from '~/server/yjs/slideIndex';

import { broadcastToEditorsByCommit, notifyControllersByCommit } from './busState.broadcast';
import { scopeKeyToId } from './busState.state';
import type { SlideIntent, SlideProgram } from './types';
import { makeScopeLabel } from './types';
type Checkpoint = { slideId: string; fingerprint: string; update: string };
import { createHash } from 'node:crypto';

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
    timer.unref?.();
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

    // Purge scope state
    canvasFor(scope)?.doc.destroy();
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

// Keep a baseline independent of the mutable in-memory layer objects. A
// revision check alone cannot catch a writer that started editing before
// another gateway saved but only fetched HEAD after that save committed.
const slideLists = new WeakMap<ScopeState, string>();
function syncList(scope: ScopeState, head: Pick<CommitDocument, 'content' | 'contentRevision'>) {
    const slides = head.content.slides.map(({ id, name, order, program }) => ({
        id,
        name,
        order,
        program
    }));
    const next = JSON.stringify(slides);
    if (slideLists.has(scope) && slideLists.get(scope) !== next) {
        const payload = JSON.stringify({
            type: 'slides_updated',
            commitId: scope.commitId,
            slides,
            revision: head.contentRevision ?? 0
        });
        broadcastToEditorsByCommit(scope.commitId, payload);
        notifyControllersByCommit(scope.commitId, payload);
    }
    slideLists.set(scope, next);
}
const revisions = new WeakMap<ScopeState, number>();
const baselines = new WeakMap<ScopeState, string>();
function fingerprint(layers: unknown) {
    return createHash('sha256').update(JSON.stringify(layers)).digest('hex');
}

// ── DB seeding & persistence ──────────────────────────────────────────────────

/**
 * Auto-seed a scope from the DB commit when the scope is freshly created (empty).
 * Fetches the commit, finds the matching slide, and populates scope.layers.
 */
export async function seedScopeFromDb(scopeId: ScopeId): Promise<boolean> {
    const scope = scopedState.get(scopeId);
    if (!scope || scope.dirty || scope.layers.size > 0 || canvasFor(scope)) return false;
    const revision = captureScopeRevision(scope);

    return runCommitPersistenceTask(scope.commitId, async () => {
        const commit = await dbCol.commits.readCanvasHead(scope.commitId);
        if (!commit?.content?.slides) throw new Error('Commit unavailable during hydration');

        const slide = (
            commit.content.slides as Array<{ id: string; layers: any[]; program?: SlideProgram }>
        ).find((s) => s.id === scope.slideId);
        if (!slide) throw new Error('Slide unavailable during hydration');
        if (
            scopedState.get(scopeId) !== scope ||
            scope.dirty ||
            scope.layers.size ||
            canvasFor(scope) ||
            captureScopeRevision(scope) !== revision
        )
            return false;

        scope.program = slide.program;
        baselines.set(scope, fingerprint(slide.layers ?? []));

        try {
            for (const layer of slide.layers) {
                if (typeof layer?.numericId === 'number') {
                    scope.layers.set(layer.numericId, migrateLegacyLayer(layer) as Layer);
                }
            }
            if (commit.isMutableHead) {
                const record = commit.checkpoints.find((c) => c.slideId === scope.slideId);
                if (record && record.fingerprint !== fingerprint(slide.layers))
                    throw Error('Canvas checkpoint does not match HEAD');
                attachCanvas(scope, record?.update);
                syncList(scope, commit);
                revisions.set(scope, commit.contentRevision ?? 0);
            }
        } catch (error) {
            scope.layers.clear();
            throw error;
        }
        scope.dirty = false;
        invalidateHydrateCache(scopeId);
        return scope.layers.size > 0;
    });
}

// DB snapshotting
export async function buildSlidesSnapshot(
    scope: ScopeState,
    headCommitId: string | null,
    checkpoint?: Map<ScopeState, number>,
    loadedHead?: Pick<CommitDocument, 'content'>,
    records?: Map<string, Checkpoint>
): Promise<Array<{ id: string; order: number; name: string; layers: Layer[] }>> {
    let existingSlides: Array<{ id: string; order: number; name: string; layers: Layer[] }> = [];

    if (headCommitId) {
        const headCommit = loadedHead ?? (await dbCol.commits.findById(headCommitId));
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
        const canvas = canvasFor(source);
        const record = records?.get(slide.id);
        if (
            !canvas &&
            (record ||
                (!baselines.has(source) &&
                    slide.layers.some((layer) => !source.layers.has(layer.numericId))))
        ) {
            throw Error('Cannot replace a slide from an unhydrated scope');
        }
        if (canvas && record) {
            if (record.fingerprint !== fingerprint(slide.layers))
                throw Error('Slide changed outside the canvas');
            canvas.merge(record.update);
            const id = scopeKeyToId.get(
                makeScopeLabel(source.projectId, source.commitId, source.slideId)
            );
            if (id !== undefined) projectCanvas(source, id);
        }
        const layers = canvas
            ? canvas.project(source.layers)
            : structuredClone(Array.from(source.layers.values()));
        const baseline = baselines.get(source);
        if (baseline && !(canvas && record)) {
            const stored = fingerprint(slide.layers);
            if (stored !== baseline && stored !== fingerprint(layers))
                throw Error('Slide changed on another gateway. Reload before saving.');
        }
        if (canvas)
            records?.set(slide.id, {
                slideId: slide.id,
                update: canvas.checkpoint(),
                fingerprint: fingerprint(layers)
            });
        return { ...slide, layers };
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
    authorEmail?: string | null,
    retries = 3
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
        const currentHead = await dbCol.commits.readCanvasHead(headId);
        if (!currentHead) return { success: false, error: 'HEAD commit not found' };
        syncList(scope, currentHead);
        const expected = currentHead.contentRevision ?? 0;
        if (!currentHead.isMutableHead || currentHead.projectId !== scope.projectId)
            throw Error('Expected an editable working copy');
        const records = new Map(currentHead.checkpoints.map((c) => [c.slideId, c]));
        const updatedSlides = await buildSlidesSnapshot(
            scope,
            headId,
            checkpoint,
            currentHead,
            records
        );
        const checkpoints = updatedSlides.flatMap((s) => records.get(s.id) ?? []);

        if (isAutoSave) {
            // Update the mutable HEAD in place
            await dbCol.commits.updateSlides(
                headId,
                updatedSlides as CommitDocument['content']['slides'],
                expected,
                message,
                checkpoints
            );
            baselines.set(
                scope,
                fingerprint(updatedSlides.find((s) => s.id === scope.slideId)!.layers)
            );
            revisions.set(scope, expected + 1);
            markScopePersisted(scope, persistedRevision);
            return { success: true };
        }

        // Manual save: create an immutable snapshot and persist the same working copy.
        // Preserve HEAD's current parentId chain on the snapshot
        const snapshotId = await dbCol.commits.saveHeadSnapshot(
            headId,
            expected,
            {
                projectId: scope.projectId,
                stageId: currentHead.stageId,
                workspaceBranch: currentHead.workspaceBranch,
                parentId: currentHead.parentId ?? null,
                authorEmail:
                    typeof authorEmail === 'string' && authorEmail.trim().length > 0
                        ? authorEmail.trim()
                        : null,
                message,
                content: { slides: updatedSlides },
                isAutoSave: false,
                isMutableHead: false
            },
            checkpoints
        );

        for (const [saved, revision] of checkpoint ?? []) {
            baselines.set(
                saved,
                fingerprint(updatedSlides.find((s) => s.id === saved.slideId)!.layers)
            );
            revisions.set(saved, expected + 1);
            markScopePersisted(saved, revision);
        }
        return { success: true, commitId: snapshotId };
    } catch (err) {
        if (
            retries > 0 &&
            canvasFor(scope) &&
            err instanceof Error &&
            err.message.startsWith('Working copy changed during save')
        )
            return writeScope(scopeId, scope, message, isAutoSave, authorEmail, retries - 1);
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
    createSlideId?: string | string[],
    intent?: SlideIntent,
    accepted?: (
        slides: Array<{ id: string; name: string; order: number }>,
        revision: number,
        changedPrograms: string[]
    ) => void,
    email?: string
): Promise<boolean> {
    return runCommitPersistenceTask(commitId, async () => {
        for (let attempt = 0; attempt < 4; attempt++) {
            try {
                const commit = await dbCol.commits.readCanvasHead(commitId);
                if (!commit?.isMutableHead) return false;
                const current = commit.content.slides;
                const { slides: merged, update } = editIndex(
                    current,
                    slides,
                    new Set(Array.isArray(createSlideId) ? createSlideId : [createSlideId]),
                    commit.indexUpdate,
                    intent
                );
                const byId = new Map(current.map((s) => [s.id, s]));
                const revision = commit.contentRevision ?? 0;
                const rows = merged.map((s) => {
                    const old = byId.get(s.id);
                    const row = { ...old, ...s, layers: old?.layers ?? [] };
                    if (!s.program) delete row.program;
                    return row;
                });
                await dbCol.commits.updateSlides(
                    commitId,
                    rows,
                    revision,
                    undefined,
                    commit.checkpoints.filter((c) => byId.has(c.slideId)),
                    update,
                    recordSlides(commit, rows, email)
                );
                for (const [id, scope] of scopedState)
                    if (scope.commitId === commitId) {
                        scope.program = merged.find((s) => s.id === scope.slideId)?.program;
                        invalidateHydrateCache(id);
                    }
                accepted?.(merged, revision + 1, changedPrograms(current, merged));
                return true;
            } catch (e) {
                if (e instanceof Error && e.message.startsWith('Working copy changed during save'))
                    continue;
                console.error('[Bus] Could not save slide metadata', e);
                return false;
            }
        }
        return false;
    });
}

/** Repair missed deltas after partitions without sending whole documents on every tick. */
export async function reconcileCanvases() {
    const active = [...scopedState].filter(
        ([id, s]) =>
            !s.retired &&
            canvasFor(s) &&
            (editorsByScope.get(id)?.size || scopeWatchers.get(id)?.size || s.dirty)
    );
    if (!active.length) return;
    const versions = await dbCol.commits.canvasRevisions([
        ...new Set(active.map(([, s]) => s.commitId))
    ]);
    const heads = new Map<string, Awaited<ReturnType<typeof dbCol.commits.readCanvasHead>>>();
    for (const [id, scope] of active) {
        if (scopedState.get(id) !== scope || scope.retired) continue;
        if (scope.dirty) {
            const outcome = await saveScope(id, 'Canvas checkpoint', true);
            if (!outcome.success) console.warn('[Canvas] Checkpoint deferred', outcome.error);
            continue;
        }
        if ((versions.get(scope.commitId) ?? 0) <= (revisions.get(scope) ?? 0)) continue;
        if (!heads.has(scope.commitId))
            heads.set(scope.commitId, await dbCol.commits.readCanvasHead(scope.commitId));
        const head = heads.get(scope.commitId);
        if (!head || scope.retired || scopedState.get(id) !== scope) continue;
        syncList(scope, head);
        const slide = head.content.slides.find((s) => s.id === scope.slideId);
        if (!slide) {
            scope.retired = true;
            continue;
        }
        scope.program = slide.program;
        invalidateHydrateCache(id);
        const record = head.checkpoints.find((c) => c.slideId === scope.slideId);
        if (record && record.fingerprint === fingerprint(slide.layers)) {
            canvasFor(scope)?.merge(record.update);
            projectCanvas(scope, id);
            baselines.set(scope, record.fingerprint);
        }
        revisions.set(scope, head.contentRevision ?? 0);
    }
}

// A name or order edit must not restart the application playing on a wall.
function changedPrograms(
    before: { id: string; program?: unknown }[],
    after: { id: string; program?: unknown }[]
) {
    const prior = new Map(before.map((s) => [s.id, s.program]));
    return after
        .filter(
            (s) => prior.has(s.id) && JSON.stringify(prior.get(s.id)) !== JSON.stringify(s.program)
        )
        .map((s) => s.id);
}

export function applySlideList(
    commitId: string,
    slides: { id: string; program?: SlideProgram }[],
    revision: number
) {
    for (const [id, scope] of scopedState) {
        if (scope.commitId !== commitId || (revisions.get(scope) ?? -1) > revision) continue;
        const row = slides.find((s) => s.id === scope.slideId);
        scope.retired = !row;
        if (!row) scope.dirty = false;
        scope.program = row?.program;
        invalidateHydrateCache(id);
    }
}

export async function replaySlideHistory(
    commitId: string,
    email: string,
    direction: 'undo' | 'redo'
) {
    return runCommitPersistenceTask(commitId, async () => {
        const head = await dbCol.commits.readCanvasHead(commitId);
        if (!head?.isMutableHead) return 'conflict' as const;
        const result = replaySlides(head, email, direction);
        const revision = head.contentRevision ?? 0;
        if (result === 'conflict') {
            await dbCol.commits.updateSlides(
                commitId,
                head.content.slides,
                revision,
                undefined,
                undefined,
                undefined,
                discardSlideConflict(head, email, direction)
            );
            return result;
        }
        if (result === 'empty') return result;
        await dbCol.commits.updateSlides(
            commitId,
            result.slides,
            revision,
            undefined,
            result.checkpoints,
            result.update,
            result.history
        );
        applySlideList(commitId, result.metadata, revision + 1);
        return {
            slides: result.metadata,
            revision: revision + 1,
            changedPrograms: changedPrograms(head.content.slides, result.metadata)
        };
    });
}
