import '@tanstack/react-start/server-only';
import { randomUUID } from 'node:crypto';

import { db } from '@repo/db';
import type { PublicDoc, SignagePlayback as Playback } from '@repo/db/collections';
import type { SignageSlideEntry, SignageSlideshowDocument } from '@repo/db/documents';
import { stageLayoutsEqual } from '@repo/db/schema';

import { wallBindingSources } from '~/lib/busState';
import { wallRevisions } from '~/lib/busState.state';

import { refreshBinding, releaseBinding, releaseIfVacant } from './bus/bus.binding';
import { getCluster } from './cluster/access';
import { dbCol } from './collections';

type Slideshow = PublicDoc<SignageSlideshowDocument>;
type Address = { projectId: string; commitId: string; slideId: string };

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

const owner = randomUUID();
const targets = new Set<string>();
const liveSince = new Map<string, { revision: number; at: number }>();
let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let busy = false;
let again = false;
const pollMs = 2000;

async function resolveEntry(
    slideshow: Slideshow,
    entry: SignageSlideEntry
): Promise<Address | null> {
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
        projectId: project.id,
        commitId: commit.id,
        slideId: entry.slideId
    };
}

async function advance(
    show: Slideshow,
    previous: Playback | undefined,
    now: number
): Promise<Playback> {
    const config = show.updatedAt;
    const existing = previous?.config === config ? previous : undefined;
    if (existing && existing.deadline.getTime() > now) return existing;
    if (existing?.current && existing.phase === 'display') {
        const gap = show.entries[existing.index].gapDurationMs ?? show.defaultGapDurationMs;
        if (gap > 0) return { ...existing, phase: 'gap', deadline: new Date(now + gap) };
    }
    for (let offset = 1; offset <= show.entries.length; offset++) {
        const index = ((existing?.index ?? -1) + offset) % show.entries.length;
        const entry = show.entries[index];
        const current = await resolveEntry(show, entry);
        if (current)
            return {
                config,
                current,
                index,
                phase: 'display',
                deadline: new Date(now + (entry.displayDurationMs ?? show.defaultDisplayDurationMs))
            };
    }
    return { config, current: null, index: -1, phase: 'display', deadline: new Date(now + 30000) };
}

async function plan(show: Slideshow) {
    const start = performance.now();
    const lease = await dbCol.signageSlideshows.claimPlanner(show.id, owner, 10000);
    if (!lease) return pollMs;
    const now = lease.now.getTime();
    const playback = await advance(show, lease.playback, now);
    const desired = playback.phase === 'gap' && show.gapMode === 'blank' ? null : playback.current;
    // Even on recovery the checkpoint and every visible wall change commit together.
    // Reapplying the same phase also restores a wall after a live override ends.
    const changed = await db.client.withSession((session) =>
        session.withTransaction(
            async () => {
                if (
                    !(await dbCol.signageSlideshows.publishPlanner(
                        show.id,
                        lease,
                        playback,
                        session
                    ))
                )
                    return 0;
                return dbCol.walls.publishSignage(show.targetWallIds, desired, session);
            },
            { writeConcern: { w: 'majority' } }
        )
    );
    if (changed)
        await Promise.all(
            show.targetWallIds.map(async (wallId) => {
                getCluster()?.relay({ kind: 'binding', wallId });
                await refreshBinding(wallId);
            })
        );
    return playback.deadline.getTime() - now - (performance.now() - start);
}

async function reconcile() {
    const active = await dbCol.signageSlideshows.findActive();
    targets.clear();
    for (const show of active) for (const id of show.targetWallIds) targets.add(id);
    // Reap removed targets even if the disabling gateway died before notification.
    const orphaned = await dbCol.walls.find({
        boundSource: 'signage',
        wallId: { $nin: [...targets] }
    });
    for (const wall of orphaned) {
        if (!(await dbCol.signageSlideshows.findEnabledByTargetWall(wall.wallId)))
            await releaseBinding(wall.wallId, wall.bindingRevision ?? 0);
    }
    for (const id of liveSince.keys()) if (!targets.has(id)) liveSince.delete(id);
    for (const id of targets) {
        if (wallBindingSources.get(id) !== 'live') {
            liveSince.delete(id);
            continue;
        }
        const revision = wallRevisions.get(id);
        if (revision === undefined) continue;
        const seen = liveSince.get(id);
        if (seen?.revision !== revision) liveSince.set(id, { revision, at: Date.now() });
        else if (Date.now() - seen.at > 15000 && getCluster()?.remotePresence())
            releaseIfVacant(id, revision, 'editor');
    }
    const waits = await Promise.all(
        active.map((show) =>
            plan(show).catch((error) => {
                console.error('[Signage] Planner failed', show.id, error);
                return pollMs;
            })
        )
    );
    return Math.min(pollMs, ...waits);
}

export async function reconcileSignageRuntimes() {
    if (busy) {
        again = true;
        return;
    }
    busy = true;
    clearTimeout(timer);
    let wait = pollMs;
    try {
        wait = await reconcile();
    } catch (error) {
        console.error('[Signage] Reconcile failed', error);
    } finally {
        busy = false;
        if (started)
            timer = setTimeout(
                () => void reconcileSignageRuntimes(),
                again ? 1 : Math.max(15, wait)
            );
        again = false;
    }
}

export async function getSignageRuntimeStatus(show: Slideshow): Promise<SignageRuntimeStatus> {
    const planner = show.enabled ? await dbCol.signageSlideshows.readPlanner(show.id) : null;
    const p = planner?.playback?.config === show.updatedAt ? planner.playback : undefined;
    const walls = await dbCol.walls.find({ wallId: { $in: show.targetWallIds } });
    return {
        state: !show.enabled ? 'disabled' : !p ? 'starting' : p.current ? 'running' : 'waiting',
        currentEntryId: p?.current ? (show.entries[p.index]?.id ?? null) : null,
        currentIndex: p?.current ? p.index : null,
        phase: p?.phase ?? null,
        nextTransitionAt: p?.deadline.getTime() ?? null,
        walls: show.targetWallIds.map((wallId) => {
            const wall = walls.find((w) => w.wallId === wallId);
            return {
                wallId,
                suppressed: show.enabled && wall?.boundSource === 'live',
                lastBindError: wall ? null : 'unknown_wall'
            };
        })
    };
}

export function startSignageRunner() {
    if (started) return;
    started = true;
    process.__SIGNAGE_CONFIG_CHANGED__ = () => void reconcileSignageRuntimes();
    process.__SIGNAGE_IS_TARGET_WALL__ = (id) => targets.has(id);
    void dbCol.signageSlideshows
        .ensureIndexes()
        .catch((error) => console.error('[Signage] Index setup failed', error));
    void reconcileSignageRuntimes();
    return async () => {
        started = false;
        clearTimeout(timer);
        process.__SIGNAGE_CONFIG_CHANGED__ = undefined;
        while (busy) await new Promise((resolve) => setTimeout(resolve, 25));
    };
}
