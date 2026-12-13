import { randomUUID } from 'node:crypto';

import { getConfigValue } from '@repo/db/config';

import { objectStore } from '~/lib/assetStorage';
import { collections, dbCol } from '~/server/collections';

import { feedBroker, feedKey, type BitcoinSnapshot } from './feed';
import { executionAvailable } from './isolate';
import { scheduler } from './runs';
import { repository } from './store';

export function startWorkspaceRuntime() {
    const db = collections.workspace;
    const runner = scheduler(db.runs, randomUUID());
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
    async function tick() {
        const active = new Set<string>();
        const samples = new Map<string, BitcoinSnapshot | undefined>();
        try {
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
                if (stopped) return;
                const targets = walls.filter(
                    (w) => w.boundProjectId === release.project && w.boundCommitId === release._id
                );
                if (!targets.length && !release.tasks.length) continue;
                const project = await dbCol.projects.findById(release.project);
                if (!project || project.deletedAt) continue;
                const repo = repository(db, objectStore(), release.project);
                if (release.backend && targets.length && !samples.has(release.project))
                    samples.set(release.project, await feeds.sample(release.project));
                if (release.backend)
                    for (const wall of targets) {
                        active.add(release._id + ':backend:' + wall.wallId);
                        await runner.step(
                            repo,
                            release,
                            'backend',
                            wall.wallId,
                            wall.boundSlideId ?? undefined,
                            samples.get(release.project)
                        );
                    }
                if (
                    project.stages.some(
                        (s) =>
                            s.id === release.stage &&
                            !s.archivedAt &&
                            s.publishedCommitId === release._id
                    )
                ) {
                    for (const task of release.tasks)
                        await runner.step(repo, release, 'task', task);
                }
            }
        } catch {
            console.warn('[Workspace] Runtime reconciliation delayed');
        } finally {
            feeds.prune(new Set(samples.keys()));
            runner.prune(stopped ? new Set() : active);
            if (!stopped) timer = setTimeout(() => void tick(), 2000).unref();
        }
    }
    void tick();
}
