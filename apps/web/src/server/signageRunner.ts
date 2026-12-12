import '@tanstack/react-start/server-only';
import type { PublicDoc } from '@repo/db/collections';
import type { SignageSlideEntry, SignageSlideshowDocument } from '@repo/db/documents';
import { stageLayoutsEqual } from '@repo/db/schema';

import {
    broadcastToControllersByWallRaw,
    editorsByScope,
    EMPTY_HYDRATE,
    hydrateWallNodes,
    notifyControllers,
    setSignageWallBlank,
    signageBlankWalls,
    unbindWall,
    wallBindingSources,
    wallBindings,
    wallsByWallId
} from '~/lib/busState';
import {
    broadcastWallBindingToEditors,
    broadcastWallBindingToGalleries,
    performLiveBind
} from '~/server/bus/bus.binding';
import { dbCol } from '~/server/collections';

import { runTransition } from './signageTransition';

type Slideshow = PublicDoc<SignageSlideshowDocument>;

type ResolvedEntry = {
    entry: SignageSlideEntry;
    projectId: string;
    commitId: string;
    slideId: string;
};

type Runtime = {
    slideshow: Slideshow;
    generation: number;
    failures: number;
    index: number;
    phase: 'display' | 'gap';
    current: ResolvedEntry | null;
    timer: ReturnType<typeof setTimeout> | null;
    nextTransitionAt: number | null;
    lastBindErrors: Map<string, string>;
};

export interface SignageRuntimeStatus {
    state: 'disabled' | 'starting' | 'running' | 'waiting';
    phase: 'display' | 'gap' | null;
    currentEntryId: string | null;
    currentIndex: number | null;
    nextTransitionAt: number | null;
    walls: Array<{
        wallId: string;
        suppressed: boolean;
        lastBindError: string | null;
    }>;
}

const runtimes = new Map<string, Runtime>();
const targetOwnerByWall = new Map<string, string>();
const suppressedWalls = new Set<string>();
let reconcileGeneration = 0;
let started = false;

function isCurrentRuntime(runtime: Runtime): boolean {
    return runtimes.get(runtime.slideshow.id) === runtime;
}

async function resolveEntry(
    slideshow: Slideshow,
    entry: SignageSlideEntry
): Promise<ResolvedEntry | null> {
    const project = await dbCol.projects.findById(entry.projectId);
    if (!project || project.deletedAt) return null;
    const stages = project.stages.filter(
        (stage) => !stage.archivedAt && stageLayoutsEqual(stage.layout, slideshow.layout)
    );
    if (stages.length !== 1) return null;
    const stage = stages[0];
    if (!stage.publishedCommitId) return null;
    const commit = await dbCol.commits.findById(stage.publishedCommitId);
    if (!commit || commit.projectId !== project.id || commit.stageId !== stage.id) return null;
    if (!commit.content.slides.some(({ id }) => id === entry.slideId)) return null;
    return {
        entry,
        projectId: project.id,
        commitId: commit.id,
        slideId: entry.slideId
    };
}

async function findNextValid(runtime: Runtime, startIndex: number) {
    const count = runtime.slideshow.entries.length;
    for (let offset = 0; offset < count; offset++) {
        const index = (startIndex + offset) % count;
        const resolved = await resolveEntry(runtime.slideshow, runtime.slideshow.entries[index]);
        if (resolved) return { index, resolved };
    }
    return null;
}

function sendBlankFrame(wallId: string) {
    setSignageWallBlank(wallId, true);
    const payload = EMPTY_HYDRATE;
    for (const entry of wallsByWallId.get(wallId) ?? []) entry.peer.send(payload);
    broadcastToControllersByWallRaw(wallId, payload);
}

async function applyRuntimeToWall(runtime: Runtime, wallId: string) {
    if (!isCurrentRuntime(runtime) || targetOwnerByWall.get(wallId) !== runtime.slideshow.id) {
        return;
    }
    if (suppressedWalls.has(wallId)) return;
    if (runtime.phase === 'gap' && runtime.slideshow.gapMode === 'blank') {
        sendBlankFrame(wallId);
        runtime.lastBindErrors.delete(wallId);
        return;
    }
    if (!runtime.current) {
        sendBlankFrame(wallId);
        runtime.lastBindErrors.delete(wallId);
        return;
    }
    const { projectId, commitId, slideId } = runtime.current;
    const result = await performLiveBind(wallId, projectId, commitId, slideId, 'signage');
    if (result.ok) runtime.lastBindErrors.delete(wallId);
    else runtime.lastBindErrors.set(wallId, result.error ?? 'bind_failed');
    if (!isCurrentRuntime(runtime) && !targetOwnerByWall.has(wallId)) {
        await clearSignageBinding(wallId);
    }
}

async function applyRuntime(runtime: Runtime) {
    await Promise.all(
        runtime.slideshow.targetWallIds.map((wallId) => applyRuntimeToWall(runtime, wallId))
    );
}

async function transition(runtime: Runtime, callback: () => Promise<void>) {
    const generation = runtime.generation;
    const ok = await runTransition(
        callback,
        () => isCurrentRuntime(runtime) && runtime.generation === generation,
        (delay, error) => {
            runtime.failures++;
            console.error(
                '[Signage] Transition failed, retrying',
                runtime.slideshow.id,
                delay,
                error
            );
            schedule(runtime, delay, callback);
        },
        runtime.failures
    );
    if (ok) runtime.failures = 0;
}

function schedule(runtime: Runtime, delayMs: number, callback: () => Promise<void>) {
    if (!isCurrentRuntime(runtime)) return;
    const generation = runtime.generation;
    runtime.nextTransitionAt = Date.now() + Math.max(1, delayMs);
    runtime.timer = setTimeout(
        () => {
            if (runtime.generation !== generation || !isCurrentRuntime(runtime)) return;
            void transition(runtime, callback);
        },
        Math.max(1, delayMs)
    );
}

async function beginDisplay(runtime: Runtime, startIndex: number) {
    runtime.nextTransitionAt = null;
    const next = await findNextValid(runtime, startIndex);
    if (!runtimes.has(runtime.slideshow.id) || runtimes.get(runtime.slideshow.id) !== runtime)
        return;
    if (!next) {
        runtime.current = null;
        runtime.phase = 'display';
        await applyRuntime(runtime);
        // Avoid a hot loop while waiting for publication/configuration changes.
        schedule(runtime, 30_000, () => beginDisplay(runtime, 0));
        return;
    }

    runtime.index = next.index;
    runtime.current = next.resolved;
    runtime.phase = 'display';
    runtime.nextTransitionAt = null;
    await applyRuntime(runtime);
    const displayDuration =
        next.resolved.entry.displayDurationMs ?? runtime.slideshow.defaultDisplayDurationMs;
    schedule(runtime, displayDuration, () => beginGap(runtime));
}

async function beginGap(runtime: Runtime) {
    if (!isCurrentRuntime(runtime)) return;
    runtime.nextTransitionAt = null;
    if (!runtime.current) return beginDisplay(runtime, runtime.index + 1);
    const gapDuration =
        runtime.current.entry.gapDurationMs ?? runtime.slideshow.defaultGapDurationMs;
    if (gapDuration <= 0) return beginDisplay(runtime, runtime.index + 1);
    runtime.phase = 'gap';
    runtime.nextTransitionAt = null;
    await applyRuntime(runtime);
    schedule(runtime, gapDuration, () => beginDisplay(runtime, runtime.index + 1));
}

async function clearSignageBinding(wallId: string) {
    if (wallBindingSources.get(wallId) !== 'signage') return;
    unbindWall(wallId);
    hydrateWallNodes(wallId);
    broadcastToControllersByWallRaw(wallId, EMPTY_HYDRATE);
    notifyControllers(wallId, false);
    await dbCol.walls.updateByWallId(wallId, {
        boundProjectId: null,
        boundCommitId: null,
        boundSlideId: null,
        boundSource: null
    });
    broadcastWallBindingToEditors(wallId);
    broadcastWallBindingToGalleries(wallId);
}

function playbackSignature(slideshow: Slideshow): string {
    return JSON.stringify([
        slideshow.layout,
        slideshow.defaultDisplayDurationMs,
        slideshow.defaultGapDurationMs,
        slideshow.gapMode,
        slideshow.targetWallIds,
        slideshow.entries
    ]);
}

export async function reconcileSignageRuntimes() {
    const generation = ++reconcileGeneration;
    await dbCol.signageSlideshows.ensureIndexes();
    const active = await dbCol.signageSlideshows.findActive();
    if (generation !== reconcileGeneration) return;

    const nextTargets = new Map<string, string>();
    for (const slideshow of active) {
        for (const wallId of slideshow.targetWallIds) nextTargets.set(wallId, slideshow.id);
    }
    const removedTargets = Array.from(targetOwnerByWall.keys()).filter(
        (wallId) => !nextTargets.has(wallId)
    );

    const nextById = new Map(active.map((slideshow) => [slideshow.id, slideshow]));
    for (const [id, runtime] of runtimes) {
        const next = nextById.get(id);
        if (next && playbackSignature(next) === playbackSignature(runtime.slideshow)) continue;
        runtime.generation++;
        if (runtime.timer) clearTimeout(runtime.timer);
        runtimes.delete(id);
    }
    targetOwnerByWall.clear();
    for (const [wallId, slideshowId] of nextTargets) {
        targetOwnerByWall.set(wallId, slideshowId);
        const scopeId = wallBindings.get(wallId);
        if (
            scopeId !== undefined &&
            wallBindingSources.get(wallId) === 'live' &&
            (editorsByScope.get(scopeId)?.size ?? 0) > 0
        ) {
            suppressedWalls.add(wallId);
        }
    }
    for (const wallId of Array.from(suppressedWalls)) {
        if (!nextTargets.has(wallId)) suppressedWalls.delete(wallId);
    }
    await Promise.all(removedTargets.map((wallId) => clearSignageBinding(wallId)));

    for (const slideshow of active) {
        const existing = runtimes.get(slideshow.id);
        if (existing) {
            existing.slideshow = slideshow;
            continue;
        }
        const runtime: Runtime = {
            slideshow,
            generation: 1,
            failures: 0,
            index: -1,
            phase: 'display',
            current: null,
            timer: null,
            nextTransitionAt: null,
            lastBindErrors: new Map()
        };
        runtimes.set(slideshow.id, runtime);
        void transition(runtime, () => beginDisplay(runtime, 0));
    }
}

export function suppressSignageWall(wallId: string) {
    suppressedWalls.add(wallId);
    signageBlankWalls.delete(wallId);
}

export function resumeSignageWall(wallId: string) {
    suppressedWalls.delete(wallId);
    const slideshowId = targetOwnerByWall.get(wallId);
    const runtime = slideshowId ? runtimes.get(slideshowId) : null;
    if (runtime)
        void applyRuntimeToWall(runtime, wallId).catch((error) => {
            if (isCurrentRuntime(runtime)) runtime.lastBindErrors.set(wallId, 'resume_failed');
            console.error('[Signage] Resume failed', wallId, error);
        });
}

export function getSignageRuntimeStatus(
    slideshow: Pick<Slideshow, 'id' | 'enabled' | 'targetWallIds'>
): SignageRuntimeStatus {
    if (!slideshow.enabled) {
        return {
            state: 'disabled',
            phase: null,
            currentEntryId: null,
            currentIndex: null,
            nextTransitionAt: null,
            walls: slideshow.targetWallIds.map((wallId) => ({
                wallId,
                suppressed: false,
                lastBindError: null
            }))
        };
    }

    const runtime = runtimes.get(slideshow.id);
    if (!runtime) {
        return {
            state: 'starting',
            phase: null,
            currentEntryId: null,
            currentIndex: null,
            nextTransitionAt: null,
            walls: slideshow.targetWallIds.map((wallId) => ({
                wallId,
                suppressed: suppressedWalls.has(wallId),
                lastBindError: null
            }))
        };
    }

    return {
        state: runtime.current && !runtime.failures ? 'running' : 'waiting',
        phase: runtime.phase,
        currentEntryId: runtime.current?.entry.id ?? null,
        currentIndex: runtime.current ? runtime.index : null,
        nextTransitionAt: runtime.nextTransitionAt,
        walls: runtime.slideshow.targetWallIds.map((wallId) => ({
            wallId,
            suppressed: suppressedWalls.has(wallId),
            lastBindError:
                runtime.lastBindErrors.get(wallId) ?? (runtime.failures ? 'transition_retry' : null)
        }))
    };
}

export function startSignageRunner() {
    if (started) return;
    started = true;
    process.__SIGNAGE_CONFIG_CHANGED__ = () => {
        void reconcileSignageRuntimes().catch((error) => {
            console.error('[Signage] Failed to reconcile runtimes', error);
        });
    };
    process.__SIGNAGE_IS_TARGET_WALL__ = (wallId) => targetOwnerByWall.has(wallId);
    process.__SIGNAGE_IS_WALL_SUPPRESSED__ = (wallId) => suppressedWalls.has(wallId);
    process.__SIGNAGE_SUPPRESS_WALL__ = suppressSignageWall;
    process.__SIGNAGE_RESUME_WALL__ = resumeSignageWall;
    process.__SIGNAGE_CONFIG_CHANGED__();
}
