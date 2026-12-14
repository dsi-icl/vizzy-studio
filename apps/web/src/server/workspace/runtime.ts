import { randomUUID } from 'node:crypto';

import { getConfigValue } from '@repo/db/config';

import { objectStore } from '~/lib/assetStorage';
import { navigateSlide, type Placement, type SlideEvent } from '~/lib/slideNavigation';
import { getCluster } from '~/server/cluster/access';
import { collections, dbCol } from '~/server/collections';

import { feedBroker, feedKey, type BitcoinSnapshot } from './feed';
import { executionAvailable } from './isolate';
import { scheduler } from './runs';
import { repository } from './store';

export function startWorkspaceRuntime() {
    const db = collections.workspace;
    void db.runs
        .createIndex({ project: 1, claimed: -1 })
        .catch(() => console.warn('[Workspace] Runtime activity index unavailable'));
    void db.journal
        .createIndex({ expires: 1 }, { expireAfterSeconds: 0 })
        .catch(() => console.warn('[Workspace] Log expiry index unavailable'));
    const runner = scheduler(db.runs, randomUUID(), db, db.journal);
    const feeds = feedBroker(db.runs, async (id) => (await getConfigValue(feedKey(id))) === true);
    let checkedUntil = 0;
    let eligible = false;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
        stopped = true;
        feeds.stop();
        clearTimeout(timer);
        runner.prune(new Set());
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    const available = () => !stopped && getCluster()?.readiness() === 'ready';
    async function tick() {
        const active = new Set<string>();
        const samples = new Map<string, BitcoinSnapshot | undefined>();
        try {
            if (!available()) return;
            await (
                await import('./wallPreview')
            )
                .expirePreviews()
                .catch(() => console.warn('[Workspace] Wall preview cleanup delayed'));
            const candidates = await db.releases
                .find({ $or: [{ backend: true }, { 'tasks.0': { $exists: true } }] })
                .toArray();
            if (!candidates.length) return;
            if (Date.now() >= checkedUntil) {
                eligible = await executionAvailable();
                checkedUntil = Date.now() + 60000;
                if (!eligible)
                    console.warn(
                        '[Workspace] No isolated Linux runner available. This node will not claim services or tasks.'
                    );
            }
            if (!eligible) return;
            const walls = await dbCol.walls.find({
                boundSource: { $in: ['gallery', 'signage'] },
                boundCommitId: { $ne: null }
            });
            for (const release of candidates) {
                if (!available()) return;
                const targets = walls.filter(
                    (w) => w.boundProjectId === release.project && w.boundCommitId === release._id
                );
                if (!targets.length && !release.tasks.length) continue;
                const project = await dbCol.projects.findById(release.project);
                if (!project || project.deletedAt) continue;
                const repo = repository(db, objectStore(), release.project);
                if (release.backend && targets.length && !samples.has(release.project))
                    samples.set(release.project, await feeds.sample(release.project));
                if (release.backend && targets.length) {
                    const content = await dbCol.commits.findById(release._id);
                    for (const wall of targets) {
                        const navigation: SlideEvent[] = [];
                        let last: Placement | undefined;
                        const history = wall.launchId
                            ? await dbCol.walls.navigationLog(
                                  wall.wallId,
                                  wall.launchId,
                                  release._id
                              )
                            : [];
                        if (wall.launchId && !history.length) continue;
                        if (!history.length && wall.boundSlideId)
                            history.push({
                                slideId: wall.boundSlideId,
                                launchId: wall.launchId ?? release._id,
                                sequence: wall.bindingRevision ?? 0,
                                effectiveAt: wall.bindingTime ?? Date.now()
                            });
                        for (const nav of history.filter(
                            (e) => e.sequence <= (wall.bindingRevision ?? 0)
                        )) {
                            const slide = content?.content.slides.find((s) => s.id === nav.slideId);
                            last = navigateSlide(last, {
                                commitId: release._id,
                                slideId: nav.slideId,
                                program: slide?.program,
                                navigation: nav
                            });
                            if (last) navigation.push(last.event);
                        }
                        if (!available()) return;
                        active.add(release._id + ':backend:' + wall.wallId);
                        await runner.step(
                            repo,
                            release,
                            'backend',
                            wall.wallId,
                            wall.boundSlideId ?? undefined,
                            samples.get(release.project),
                            navigation
                        );
                    }
                }
                if (
                    project.stages.some(
                        (s) =>
                            s.id === release.stage &&
                            !s.archivedAt &&
                            s.publishedCommitId === release._id
                    )
                ) {
                    for (const task of release.tasks) {
                        if (!available()) return;
                        await runner.step(repo, release, 'task', task);
                    }
                }
            }
        } catch {
            console.warn('[Workspace] Runtime reconciliation delayed');
        } finally {
            feeds.prune(available() ? new Set(samples.keys()) : new Set());
            runner.prune(!available() ? new Set() : active);
            if (!stopped) timer = setTimeout(() => void tick(), 2000).unref();
        }
    }
    void tick();
}
