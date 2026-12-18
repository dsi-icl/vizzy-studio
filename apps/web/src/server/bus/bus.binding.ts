import { stageLayoutsEqual } from '@repo/db/schema';
import type { Peer } from 'crossws';

import {
    allEditors,
    allGalleries,
    bindWall,
    unbindWall,
    EMPTY_HYDRATE,
    broadcastToControllersByWallRaw,
    cancelWallUnbindGrace,
    galleriesByWallId,
    getOrCreateScope,
    getWallHydratePayload,
    getWallNodeCount,
    hydrateWallNodes,
    internScope,
    notifyControllers,
    peers,
    scopedState,
    seedScopeFromDb,
    sendJSON,
    wallBindings,
    wallBindingSources,
    wallsByWallId
} from '~/lib/busState';
import { previewWalls, wallNavigation } from '~/lib/busState.state';
import {
    controllersByWallId,
    wallRevisions,
    editorsByScope,
    scopeLabel
} from '~/lib/busState.state';
import { makeScopeLabel, type GSMessage, type SlideProgram } from '~/lib/types';
import { getCluster } from '~/server/cluster/access';
import { dbCol } from '~/server/collections';

export const BIND_OVERRIDE_TIMEOUT_MS = 20_000;
const wallBindQueues = new Map<string, Promise<unknown>>();

export interface PendingBindOverride {
    requestId: string;
    requesterPeerId: string;
    requesterEmail?: string;
    wallId: string;
    projectId: string;
    commitId: string;
    slideId: string;
    timer: ReturnType<typeof setTimeout>;
    revision: number;
}

export const pendingBindOverrides = new Map<string, PendingBindOverride>();
export const pendingBindOverrideByWall = new Map<string, string>();

export function clearPendingBindOverride(requestId: string): PendingBindOverride | null {
    const pending = pendingBindOverrides.get(requestId);
    if (!pending) return null;
    clearTimeout(pending.timer);
    pendingBindOverrides.delete(requestId);
    if (pendingBindOverrideByWall.get(pending.wallId) === requestId) {
        pendingBindOverrideByWall.delete(pending.wallId);
    }
    return pending;
}

export function sendBindOverrideResult(
    requesterPeerId: string,
    payload: Extract<GSMessage, { type: 'bind_override_result' }>
) {
    getCluster()?.relay({
        kind: 'approval',
        wallId: payload.wallId,
        payload: JSON.stringify(payload)
    });
    const requester = peers.get(requesterPeerId);
    if (requester) {
        sendJSON(requester.peer, payload);
    }
    const galleries = galleriesByWallId.get(payload.wallId);
    if (galleries) {
        const raw = JSON.stringify(payload);
        for (const gallery of galleries) {
            gallery.peer.send(raw);
        }
    }
}

export function clusterWallCount(wallId: string) {
    const remotes = getCluster()?.remotePresence();
    return (
        getWallNodeCount(wallId) +
        (remotes?.reduce((n, p) => n + (p.walls.get(wallId) ?? 0), 0) ?? 0)
    );
}

export function broadcastWallNodeCountToEditors(wallId: string) {
    const payload = JSON.stringify({
        type: 'wall_node_count',
        wallId,
        connectedNodes: clusterWallCount(wallId)
    } satisfies GSMessage);
    for (const entry of allEditors) {
        entry.peer.send(payload);
    }
}

export async function resolveBoundSlideId(
    projectId: string,
    commitId: string,
    requestedSlideId: string
): Promise<string | null> {
    let commit: Awaited<ReturnType<typeof dbCol.commits.findById>> = null;
    try {
        commit = await dbCol.commits.findById(commitId);
    } catch {
        return null;
    }
    if (!commit || String(commit.projectId) !== projectId) return null;
    const slides = (commit.content?.slides as Array<{ id?: string }>) ?? [];
    if (slides.some((s) => s.id === requestedSlideId)) return requestedSlideId;
    return slides[0]?.id ?? null;
}

/** Each slide's id, order, name and its one background (decision 88), for controllers. */
export async function getSlidesMetadata(
    commitId: string
): Promise<Array<{ id: string; order: number; name: string; program?: SlideProgram }>> {
    try {
        const commit = await dbCol.commits.findById(commitId);
        const slides =
            (commit?.content?.slides as Array<{
                id?: string;
                order?: number;
                name?: string;
                program?: SlideProgram;
            }>) ?? [];
        return slides
            .filter(
                (
                    slide
                ): slide is { id: string; order?: number; name?: string; program?: SlideProgram } =>
                    typeof slide?.id === 'string'
            )
            .map((slide, index) => ({
                id: slide.id,
                order: typeof slide.order === 'number' ? slide.order : index,
                name:
                    typeof slide.name === 'string' && slide.name.length > 0
                        ? slide.name
                        : String(index + 1),
                ...(slide.program && { program: slide.program })
            }));
    } catch (error) {
        console.warn(`[WS] Failed to read slides metadata for commit ${commitId}:`, error);
        return [];
    }
}

export async function sendSlidesSnapshotToControllerPeer(peer: Peer, commitId: string) {
    const slides = await getSlidesMetadata(commitId);
    sendJSON(peer, { type: 'slides_updated', commitId, slides });
}

export async function broadcastSlidesSnapshotToControllersByWall(wallId: string, commitId: string) {
    const slides = await getSlidesMetadata(commitId);
    broadcastToControllersByWallRaw(
        wallId,
        JSON.stringify({ type: 'slides_updated', commitId, slides } satisfies GSMessage)
    );
}

export function broadcastWallBindingToEditors(wallId: string) {
    const boundScope = wallBindings.get(wallId);
    const scope = boundScope !== undefined ? scopedState.get(boundScope) : null;
    const boundSource = wallBindingSources.get(wallId);
    const payload = JSON.stringify({
        type: 'wall_binding_status',
        wallId,
        bound: boundScope !== undefined,
        ...(scope
            ? {
                  projectId: scope.projectId,
                  commitId: scope.commitId,
                  slideId: scope.slideId,
                  customRenderUrl: scope.customRenderUrl,
                  boundSource
              }
            : {})
    } satisfies GSMessage);
    for (const entry of allEditors) {
        entry.peer.send(payload);
    }
}

export function broadcastWallBindingToGalleries(wallId: string) {
    const boundScope = wallBindings.get(wallId);
    const scope = boundScope !== undefined ? scopedState.get(boundScope) : null;
    const payload = JSON.stringify({
        type: 'wall_binding_changed',
        revision: wallRevisions.get(wallId),
        wallId,
        bound: boundScope !== undefined,
        ...(scope
            ? { projectId: scope.projectId, commitId: scope.commitId, slideId: scope.slideId }
            : {}),
        source: wallBindingSources.get(wallId)
    } satisfies GSMessage);
    for (const entry of allGalleries) {
        entry.peer.send(payload);
    }
    if (boundScope === undefined) {
        const unboundPayload = JSON.stringify({ type: 'wall_unbound', wallId } satisfies GSMessage);
        for (const entry of allGalleries) {
            entry.peer.send(unboundPayload);
        }
    }
}

export function broadcastProjectsChanged(projectId?: string) {
    getCluster()?.changed(projectId);
    const payload = JSON.stringify({
        type: 'projects_changed',
        ...(projectId ? { projectId } : {})
    } satisfies GSMessage);
    for (const entry of allGalleries) {
        entry.peer.send(payload);
    }
}

export async function sendGalleryStateSnapshot(
    peer: Peer,
    wallId?: string,
    includeWallLayout = false
) {
    const candidateWallIds = new Set<string>();
    if (wallId) {
        candidateWallIds.add(wallId);
    } else {
        for (const remote of getCluster()?.remotePresence() ?? [])
            for (const id of remote.walls.keys()) candidateWallIds.add(id);
        for (const known of wallsByWallId.keys()) candidateWallIds.add(known);
        for (const known of wallBindings.keys()) candidateWallIds.add(known);
    }

    const walls = Array.from(candidateWallIds).map((id) => {
        const boundScope = wallBindings.get(id);
        const scope = boundScope !== undefined ? scopedState.get(boundScope) : null;
        return {
            wallId: id,
            connectedNodes: clusterWallCount(id),
            bound: boundScope !== undefined,
            ...(scope
                ? {
                      projectId: scope.projectId,
                      commitId: scope.commitId,
                      slideId: scope.slideId,
                      source: wallBindingSources.get(id)
                  }
                : {})
        };
    });

    let publishedProjects: Array<{ projectId: string; publishedCommitId: string | null }> = [];
    let layout:
        | { columns: number; rows: number; screenWidth: number; screenHeight: number }
        | undefined;
    try {
        publishedProjects = await dbCol.projects.findPublishedCommitRefs();
        if (wallId && includeWallLayout) {
            const wall = await dbCol.walls.findByWallId(wallId);
            if (wall?.layoutTemplate) {
                layout = {
                    columns: wall.layoutTemplate.columns,
                    rows: wall.layoutTemplate.rows,
                    screenWidth: wall.layoutTemplate.screenWidth,
                    screenHeight: wall.layoutTemplate.screenHeight
                };
            }
        }
    } catch (error) {
        console.warn('[WS] gallery_state: failed to read published projects snapshot', error);
    }

    sendJSON(peer, {
        type: 'gallery_state',
        ...(wallId ? { wallId } : {}),
        ...(layout ? { layout } : {}),
        walls,
        publishedProjects
    });
}

export function broadcastGalleryStateSnapshot(wallId: string) {
    for (const entry of galleriesByWallId.get(wallId) ?? []) {
        const role = entry.meta.authContext?.user?.role;
        const isAssignedGallery =
            entry.meta.authContext?.device?.kind === 'gallery' &&
            entry.meta.authContext.device.wallId === wallId;
        const canReceiveWallLayout = isAssignedGallery || role === 'admin' || role === 'operator';
        void sendGalleryStateSnapshot(entry.peer, wallId, canReceiveWallLayout);
    }
}

export async function findWallForBind(wallId: string) {
    try {
        return await dbCol.walls.findByWallId(wallId);
    } catch (error) {
        console.warn(`[WS] Failed to read wall ${wallId} for bind authorization:`, error);
        return null;
    }
}

export async function isWallTargetedBySignage(wallId: string): Promise<boolean> {
    if (process.__SIGNAGE_IS_TARGET_WALL__?.(wallId)) return true;
    return Boolean(await dbCol.signageSlideshows.findEnabledByTargetWall(wallId));
}

async function performLiveBindNow(
    wallId: string,
    projectId: string,
    commitId: string,
    requestedSlideId: string,
    source: 'live' | 'gallery' = 'live',
    signageLease = false,
    expectedRevision?: number,
    boundByEmail?: string
): Promise<{ ok: boolean; resolvedSlideId?: string; error?: string }> {
    try {
        cancelWallUnbindGrace(wallId);
        if (await isWallTargetedBySignage(wallId)) {
            if (source !== 'live' || !signageLease) return { ok: false, error: 'signage_owned' };
        }
        const [resolvedSlideId, project, commit, wallExists] = await Promise.all([
            resolveBoundSlideId(projectId, commitId, requestedSlideId),
            dbCol.projects.findById(projectId),
            dbCol.commits.findById(commitId),
            dbCol.walls.findOne({ wallId })
        ]);
        if (!wallExists) {
            return { ok: false, error: 'unknown_wall' };
        }
        if (!resolvedSlideId) {
            return { ok: false, error: 'invalid_slide' };
        }
        if (!project || !commit || commit.projectId !== projectId) {
            return { ok: false, error: 'invalid_commit' };
        }
        const stage = project.stages.find(({ id }) => id === commit.stageId);
        if (!stage) return { ok: false, error: 'invalid_stage' };
        const revision = wallExists.bindingRevision ?? 0;
        if (expectedRevision !== undefined && expectedRevision !== revision)
            return { ok: false, error: 'stale_binding' };
        const wallLayout = wallExists.layoutTemplate;
        if (source === 'live' && wallLayout && !stageLayoutsEqual(stage.layout, wallLayout)) {
            return { ok: false, error: 'layout_mismatch' };
        }

        const scopeId = internScope(projectId, commitId, resolvedSlideId);
        const scope = getOrCreateScope(
            scopeId,
            projectId,
            commitId,
            resolvedSlideId,
            project?.customRenderUrl ?? undefined,
            project?.customRenderCompat,
            project?.customRenderProxy,
            stage.layout,
            stage.id
        );

        if (scope.layers.size === 0) {
            await seedScopeFromDb(scopeId);
        }

        const launchId =
            expectedRevision !== undefined &&
            wallExists.boundCommitId === commitId &&
            wallExists.boundSource === source &&
            wallExists.launchId
                ? wallExists.launchId
                : crypto.randomUUID();
        const bindingTime = Date.now();
        // Persist authorization metadata before telling wall clients to request
        // the newly bound project's assets.
        if (
            !(await dbCol.walls.changeBinding(wallId, revision, {
                projectId,
                commitId,
                slideId: resolvedSlideId,
                launchId,
                bindingTime,
                boundByEmail,
                source
            }))
        )
            return { ok: false, error: 'stale_binding' };
        previewWalls.delete(wallId);
        wallNavigation.set(wallId, { launchId, sequence: revision + 1, effectiveAt: bindingTime });
        applyBinding(wallId, revision + 1, scopeId, source);
        if (source === 'live') {
            void import('../workspace/live')
                .then((m) => m.prepareLiveDraft(projectId, commitId))
                .catch(() => console.warn('[Workspace] Could not prepare live draft', projectId));
        }
        getCluster()?.relay({ kind: 'binding', wallId });
        console.log(
            `[WS] Wall ${wallId} bound to scope=${makeScopeLabel(projectId, commitId, resolvedSlideId)}`
        );
        return { ok: true, resolvedSlideId };
    } catch (err) {
        console.error(
            `[WS] bind_wall failed for ${wallId} (${makeScopeLabel(projectId, commitId, requestedSlideId)}):`,
            err
        );
        return { ok: false, error: 'bind_failed' };
    }
}

function installRevision(wallId: string, revision: number) {
    wallRevisions.set(wallId, revision);
    for (const entry of controllersByWallId.get(wallId) ?? []) {
        const grant = entry.meta.authContext?.portal;
        if (grant && grant.revision !== revision) entry.peer.close(1008, 'Wall binding changed');
    }
}

function applyBinding(
    wallId: string,
    revision: number,
    scopeId: number,
    source: 'live' | 'gallery' | 'signage'
) {
    const scope = scopedState.get(scopeId);
    if (!scope) throw Error('Binding scope missing');
    const { projectId, commitId, slideId: resolvedSlideId } = scope;
    installRevision(wallId, revision);
    cancelWallUnbindGrace(wallId);
    bindWall(wallId, scopeId, source);

    notifyControllers(
        wallId,
        true,
        projectId,
        commitId,
        resolvedSlideId,
        scopedState.get(scopeId)?.customRenderUrl
    );
    try {
        hydrateWallNodes(wallId);
        broadcastToControllersByWallRaw(wallId, getWallHydratePayload(scopeId, wallId));
        void broadcastSlidesSnapshotToControllersByWall(wallId, commitId);
    } catch (err) {
        console.error(
            `[WS] bind_wall hydrate failed for ${wallId} (${makeScopeLabel(projectId, commitId, resolvedSlideId)}):`,
            err
        );
    }

    broadcastWallBindingToEditors(wallId);
    broadcastWallBindingToGalleries(wallId);
    broadcastWallNodeCountToEditors(wallId);

    if (source !== 'signage') getCluster()?.relay({ kind: 'snapshot_request', wallId, revision });
}

function applyUnbound(wallId: string, revision: number) {
    previewWalls.delete(wallId);
    wallNavigation.delete(wallId);
    installRevision(wallId, revision);
    cancelWallUnbindGrace(wallId);
    if (!wallBindings.has(wallId)) return;
    unbindWall(wallId);
    hydrateWallNodes(wallId);
    broadcastToControllersByWallRaw(wallId, EMPTY_HYDRATE);
    notifyControllers(wallId, false);
    broadcastWallBindingToEditors(wallId);
    broadcastWallBindingToGalleries(wallId);
    broadcastWallNodeCountToEditors(wallId);
}

// Serialize local hydration with independent gateway writes. Only MongoDB can advance a revision.
async function queueWall<T>(wallId: string, operation: () => Promise<T>) {
    const previous = wallBindQueues.get(wallId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(operation);
    wallBindQueues.set(wallId, next);
    try {
        return await next;
    } finally {
        if (wallBindQueues.get(wallId) === next) wallBindQueues.delete(wallId);
    }
}

export async function performLiveBind(
    wallId: string,
    projectId: string,
    commitId: string,
    requestedSlideId: string,
    source: 'live' | 'gallery' = 'live',
    signageLease = false,
    expectedRevision?: number,
    boundByEmail?: string
): Promise<{ ok: boolean; resolvedSlideId?: string; error?: string }> {
    return queueWall(wallId, () =>
        performLiveBindNow(
            wallId,
            projectId,
            commitId,
            requestedSlideId,
            source,
            signageLease,
            expectedRevision,
            boundByEmail
        )
    );
}

export function releaseBinding(wallId: string, expectedRevision?: number) {
    return queueWall(wallId, async () => {
        const wall = await dbCol.walls.findByWallId(wallId);
        if (!wall) return false;
        const revision = wall.bindingRevision ?? 0;
        if (expectedRevision !== undefined && expectedRevision !== revision) return false;
        if (!(await dbCol.walls.changeBinding(wallId, revision, null))) return false;
        applyUnbound(wallId, revision + 1);
        getCluster()?.relay({ kind: 'binding', wallId });
        return true;
    });
}

// Retain the launch and binding owner while advancing the navigation sequence.
export async function refreshLivePrograms(commitId: string, slides: string[]) {
    const walls = await dbCol.walls.refreshLivePrograms(commitId, slides);
    for (const wallId of walls) getCluster()?.relay({ kind: 'binding', wallId });
    await Promise.all(walls.map((wallId) => refreshBinding(wallId)));
}

export function refreshBinding(wallId: string, minRevision?: number) {
    return queueWall(wallId, async () => {
        const local = wallRevisions.get(wallId) ?? 0;
        if (minRevision !== undefined && minRevision <= local) return;
        const wall = await dbCol.walls.findByWallId(wallId);
        if (!wall) {
            if (local) {
                applyUnbound(wallId, local);
                wallRevisions.delete(wallId);
            }
            return;
        }
        const {
            bindingRevision: revision = 0,
            boundSource: source,
            boundProjectId: projectId,
            boundCommitId: commitId,
            boundSlideId: slideId
        } = wall;
        if (revision <= local) return;

        if (!source || !projectId || !commitId || !slideId) {
            applyUnbound(wallId, revision);
            return;
        }
        const [project, commit] = await Promise.all([
            dbCol.projects.findById(projectId),
            dbCol.commits.findById(commitId)
        ]);
        const stage = project?.stages.find((s) => s.id === commit?.stageId);
        if (
            !project ||
            !stage ||
            commit?.projectId !== projectId ||
            !commit.content.slides.some((s) => s.id === slideId)
        )
            return;
        const id = internScope(projectId, commitId, slideId);
        const state = getOrCreateScope(
            id,
            projectId,
            commitId,
            slideId,
            project.customRenderUrl ?? undefined,
            project.customRenderCompat,
            project.customRenderProxy,
            stage.layout,
            stage.id
        );
        if (!state.layers.size) await seedScopeFromDb(id);
        // A cached scope may predate the slide metadata revision, including after a missed relay.
        if (source === 'live')
            state.program = commit.content.slides.find((s) => s.id === slideId)?.program;
        if (wall.programPreview) previewWalls.add(wallId);
        else previewWalls.delete(wallId);
        wallNavigation.set(wallId, {
            launchId: wall.launchId ?? commitId,
            sequence: revision,
            effectiveAt: wall.bindingTime ?? wall.updatedAt ?? Date.now()
        });
        applyBinding(wallId, revision, id, source);
    });
}

export function releaseIfVacant(wallId: string, revision: number, reason: 'wall' | 'editor') {
    if (previewWalls.has(wallId)) return;
    const cluster = getCluster();
    const remote = cluster?.remotePresence();
    if (cluster && !remote) return;
    const scopeId = wallBindings.get(wallId);
    if (
        scopeId === undefined ||
        wallRevisions.get(wallId) !== revision ||
        wallBindingSources.get(wallId) === 'signage'
    )
        return;
    if (reason === 'wall') {
        if (clusterWallCount(wallId) > 0) return;
    } else if (
        wallBindingSources.get(wallId) !== 'live' ||
        editorsByScope.get(scopeId)?.size ||
        remote?.some((p) => p.editors.includes(scopeLabel(scopeId)))
    )
        return;
    void releaseBinding(wallId, revision).catch((e) =>
        console.error('[Cluster] Release failed', e)
    );
}
export function applyDecision(data: { wallId: string; requestId: string; allow: boolean }) {
    const pending = pendingBindOverrides.get(data.requestId);
    if (!pending || pending.wallId !== data.wallId) return;
    clearPendingBindOverride(data.requestId);
    if (!data.allow) {
        sendBindOverrideResult(pending.requesterPeerId, {
            type: 'bind_override_result',
            requestId: pending.requestId,
            wallId: pending.wallId,
            allow: false,
            reason: 'denied'
        });
        return;
    }

    void (async () => {
        const result = await performLiveBind(
            pending.wallId,
            pending.projectId,
            pending.commitId,
            pending.slideId,
            'live',
            false,
            pending.revision,
            pending.requesterEmail
        );
        sendBindOverrideResult(pending.requesterPeerId, {
            type: 'bind_override_result',
            requestId: pending.requestId,
            wallId: pending.wallId,
            allow: result.ok,
            reason: result.ok
                ? 'approved'
                : result.error === 'unknown_wall'
                  ? 'unknown_wall'
                  : 'invalid'
        });
    })();
}

// Portal HTTP and the controller socket share the same binding revision fence.
// Only slide selection inside the currently loaded Gallery presentation is delegated.
export async function navigateBoundSlide(
    wall: string,
    project: string,
    commit: string,
    slide: string,
    revision: number
) {
    const scope = scopedState.get(wallBindings.get(wall) ?? -1);
    if (
        !scope ||
        scope.projectId !== project ||
        scope.commitId !== commit ||
        wallRevisions.get(wall) !== revision ||
        wallBindingSources.get(wall) !== 'gallery'
    )
        return { ok: false, error: 'stale_binding', resolvedSlideId: undefined };
    if (!(await getSlidesMetadata(commit)).some((s) => s.id === slide))
        return { ok: false, error: 'invalid_slide', resolvedSlideId: undefined };
    return performLiveBind(wall, project, commit, slide, 'gallery', false, revision);
}
