import '@tanstack/react-start/server-only';
import { randomUUID } from 'node:crypto';

import { db } from '@repo/db';
import type { PublicDoc } from '@repo/db/collections';
import type { SignageSlideEntry, SignageSlideshowDocument } from '@repo/db/documents';
import { stageLayoutsEqual } from '@repo/db/schema';

import { wallBindingSources } from '~/lib/busState';
import { wallRevisions } from '~/lib/busState.state';

import { refreshBinding, releaseBinding, releaseIfVacant } from './bus/bus.binding';
import { getCluster } from './cluster/access';
import { dbCol } from './collections';
import { holdProcessSlot } from './processSlot';
import { advance } from './signagePlayback';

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
/** Slideshows whose planner lease this runner claimed. */
const planned = new Set<string>();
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

async function plan(show: Slideshow) {
    const start = performance.now();
    const lease = await dbCol.signageSlideshows.claimPlanner(show.id, owner, 10000);
    if (!lease) return pollMs;
    planned.add(show.id);
    const now = lease.now.getTime();
    const playback = await advance(show, lease.playback, now, (entry) => resolveEntry(show, entry));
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
            releaseIfVacant(id, revision);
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
        currentEntryId: p?.current ? p.entryId : null,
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

/**
 * Run this gateway's signage planner, one per process. A dev server reload replaces the runner
 * from freshly evaluated modules only after the earlier one stopped and handed back its planner
 * leases.
 */
export function startSignageRunner() {
    return holdProcessSlot('__vizzySignageRunner', 'Signage', runSignageRunner).stop;
}

function runSignageRunner() {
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
        // The next planner, here after a reload or on another gateway, need not wait for expiry.
        await Promise.all(
            [...planned].map((id) =>
                dbCol.signageSlideshows
                    .releasePlanner(id, owner)
                    .catch(() => console.warn('[Signage] Planner lease left to expire', id))
            )
        );
        planned.clear();
    };
}
