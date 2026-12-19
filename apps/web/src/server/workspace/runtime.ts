import { randomUUID } from 'node:crypto';

import { getConfigValue } from '@repo/db/config';

import { objectStore } from '~/lib/assetStorage';
import { navigateSlide, type Placement, type SlideEvent } from '~/lib/slideNavigation';
import { getCluster } from '~/server/cluster/access';
import { collections, dbCol } from '~/server/collections';
import { claimProcessSlot } from '~/server/processSlot';

import { limits, defaults, budgetKeys, validBudget } from './budget';
import { feedBroker, type FeedSamples } from './feed';
import { approvedInputs } from './inputs';
import { executionAvailable, invokeForProject } from './isolate';
import { admission, servicePlan } from './placement';
import { createPreviewRuntime } from './previewRuntime';
import { snapshotPublisher, publishSnapshots } from './publicBus';
import { routing, type Invocation, type Snapshot } from './routing';
import { scheduler, runKey, readBundle } from './runs';
import { repository } from './store';
import { observe } from './trace';

/**
 * Run this gateway's workspace runtime, one per process. A dev server reload starts it again from
 * freshly evaluated modules: the earlier runtime stops first, releasing its leases, and only then
 * does this one start its loops. Resolves the returned stop once this runtime has stopped.
 */
export function startWorkspaceRuntime() {
    let stopping: Promise<void> | undefined;
    const stop = (): Promise<void> => (stopping ??= running.then((halt) => halt?.()));
    const { retired } = claimProcessSlot('__vizzyWorkspaceRuntime', 'Workspace', stop);
    const running: Promise<(() => Promise<void>) | undefined> = retired.then(() =>
        stopping ? undefined : runWorkspaceRuntime()
    );
    return stop;
}

function runWorkspaceRuntime() {
    const db = collections.workspace;
    void db.runs
        .createIndex({ project: 1, claimed: -1 })
        .catch(() => console.warn('[Workspace] Runtime activity index unavailable'));
    void db.journal
        .createIndex({ expires: 1 }, { expireAfterSeconds: 0 })
        .catch(() => console.warn('[Workspace] Log expiry index unavailable'));
    const runner = scheduler(
        db.runs,
        randomUUID(),
        db,
        db.journal,
        async (r, task, session) => {
            if (!available()) return false;
            if (await dbCol.projects.taskStage(r.project, r.stage, r._id, false, session))
                return true;
            return (
                !!r.boundTasks?.includes(task) &&
                (await dbCol.projects.taskStage(r.project, r.stage, r._id, true, session)) &&
                (await dbCol.walls.taskBinding(r.project, r._id, session))
            );
        },
        {
            resume(run) {
                const cached = standby.get(run._id);
                standby.delete(run._id);
                return cached && cached.sequence === run.sequence && cached.raw === run.state
                    ? cached.state
                    : undefined;
            },
            yielded: (id) => routing.send({ type: 'wake', id }),
            valid: () => available() && eligible,
            published: (r, session) =>
                dbCol.projects.taskStage(r.project, r.stage, r._id, false, session, true),
            broadcast(run, release) {
                const message: Snapshot = {
                    type: 'checkpoint',
                    project: release.project,
                    id: run._id,
                    release: release._id,
                    source: release.source,
                    contract: run.contract,
                    sequence: run.sequence!,
                    updated: run.updated!.getTime(),
                    value: JSON.parse(run.state!)?.public ?? null
                };
                snapshot(message);
                routing.send(message);
                if (
                    run._id.includes(':service:') &&
                    release.services?.[run._id.split(':')[2]]?.warm
                ) {
                    const successor = routing
                        .candidates(run._id)
                        .find((p) => p.boot !== getCluster()?.boot && p.free > 0);
                    if (successor)
                        routing.send(
                            {
                                type: 'standby',
                                id: run._id,
                                sequence: run.sequence!,
                                release: release._id,
                                state: run.state!
                            },
                            successor.boot
                        );
                }
            }
        }
    );
    const feeds = feedBroker(db.runs, approvedInputs);
    const snapshots = snapshotPublisher(db.runs, () => available());
    let stopped = false,
        eligible = false,
        checking = false,
        checkedUntil = 0;
    const available = () => !stopped && getCluster()?.readiness() === 'ready';
    const previews = createPreviewRuntime(() => available() && eligible);
    const admit = admission();
    const seenRemote = new Map<string, number>();
    const views = new Map<string, Snapshot>();
    const sampling = new Set<string>();
    const inputs = new Map<string, FeedSamples>();
    const jobs = new Map<string, () => Promise<void>>();
    const jobProjects = new Map<string, string>();
    const inFlight = new Set<string>();
    const warm = new Map<string, string>();
    const standby = new Map<string, { sequence: number; raw: string; state: unknown }>();
    let projects = new Set<string>();
    let selected = new Map<string, string>();
    let lastDiscovery = 0;
    let discovering = false;
    function snapshot(s: Snapshot, fromPeer = false) {
        if (!available()) return;
        if (fromPeer && jobs.has(s.id) && !runner.owns(s.id))
            seenRemote.set(s.id, performance.now());
        if (s.id.startsWith(s.release + ':backend:')) {
            void publishSnapshots(db.runs, {
                _id: s.id,
                project: s.project,
                sequence: s.sequence,
                updated: new Date(s.updated),
                state: JSON.stringify({ public: s.value })
            }).catch(() => {});
        } else if (
            s.id.startsWith(s.project + ':service:') &&
            selected.get(s.id) === s.release &&
            (views.get(s.id)?.sequence ?? -1) < s.sequence
        )
            views.set(s.id, s);
    }
    function launch(id: string) {
        const fn = jobs.get(id);
        if (!available() || !eligible || !fn || inFlight.has(id)) return;
        inFlight.add(id);
        void fn()
            .catch(() => console.warn('[Workspace] Delayed execution', id))
            .finally(() => inFlight.delete(id));
    }
    const hooks = {
        snapshot: (s: Snapshot) => snapshot(s, true),
        standby(id: string, release: string, sequence: number, raw: string) {
            if (
                !available() ||
                selected.get(id) !== release ||
                (standby.get(id)?.sequence ?? 0) >= sequence
            )
                return;
            if (standby.size >= 64) standby.delete(standby.keys().next().value!);
            standby.set(id, { raw, sequence, state: JSON.parse(raw) });
            routing.acknowledge(id, release, sequence);
        },
        wake(id: string) {
            seenRemote.delete(id);
            launch(id);
        },
        async invoke(call: Invocation) {
            if (!available() || !eligible) throw Error('Unavailable');
            if (call.preview) return previews.remote(call);
            const repo = repository(db, objectStore(), call.project);
            const bundle = await readBundle(repo, call.artifact);
            const fn = bundle.programs.find((p) => p.kind === 'function' && p.name === call.name);
            if (!fn) throw Error('Unknown function');
            return invokeForProject(
                repo.id,
                fn.code,
                observe(db.journal, repo.id, fn, call.artifact, call.wall),
                ...call.args
            );
        }
    };
    routing.onWake(launch);
    async function discover() {
        const active = new Map<string, () => Promise<void>>();
        const nextJobProjects = new Map<string, string>();
        const nextProjects = new Set<string>();
        const nextSelected = new Map<string, string>();
        const candidates = await db.releases
            .find({
                $or: [
                    { backend: true },
                    { 'tasks.0': { $exists: true } },
                    { services: { $exists: true, $ne: {} } }
                ]
            })
            .toArray();
        const walls = await dbCol.walls.find({
            boundSource: { $in: ['gallery', 'signage'] },
            boundCommitId: { $ne: null }
        });
        const cache = new Map<string, ReturnType<typeof dbCol.projects.findById>>();
        for (const release of candidates) {
            const targets = walls.filter(
                (w) => w.boundProjectId === release.project && w.boundCommitId === release._id
            );
            if (
                !targets.length &&
                !release.tasks.length &&
                !Object.keys(release.services ?? {}).length
            )
                continue;
            if (!cache.has(release.project))
                cache.set(release.project, dbCol.projects.findById(release.project));
            const project = await cache.get(release.project);
            if (!project || project.deletedAt) continue;
            const repo = repository(db, objectStore(), release.project);
            const stage = project.stages.find((s) => s.id === release.stage && !s.archivedAt);
            if (!stage) continue;
            function schedule(
                kind: 'service' | 'task' | 'backend',
                key: string,
                run: () => Promise<void>
            ) {
                const id = runKey(release, kind, key);
                if (kind !== 'task') nextJobProjects.set(id, release.project);
                active.set(id, async () => {
                    const list = routing.candidates(id);
                    const boot = getCluster()?.boot;
                    const owns = runner.owns(id);
                    const rank = list.filter((m) => m.free > 0).findIndex((m) => m.boot === boot);
                    if (
                        !owns &&
                        kind === 'service' &&
                        release.services?.[key]?.warm &&
                        list[1]?.boot === boot &&
                        warm.get(id) !== release.artifact
                    ) {
                        await readBundle(repo, release.artifact);
                        warm.set(id, release.artifact);
                    }
                    if (!owns && performance.now() - (seenRemote.get(id) ?? -Infinity) < 1100)
                        return;
                    if (!admit(id, rank, owns)) return;
                    if (kind !== 'task' && !inputs.has(release.project)) return;
                    await run();
                });
            }
            for (const [key] of servicePlan(
                release,
                project,
                walls.some((w) => w.boundProjectId === release.project)
            )) {
                nextProjects.add(release.project);
                nextSelected.set(runKey(release, 'service', key), release._id);
                schedule('service', key, () =>
                    runner.step(
                        repo,
                        release,
                        'service',
                        key,
                        undefined,
                        inputs.get(release.project)
                    )
                );
            }
            if (release.backend && targets.length) {
                nextProjects.add(release.project);
                const content = await dbCol.commits.findById(release._id);
                for (const wall of targets) {
                    const navigation: SlideEvent[] = [];
                    let last: Placement | undefined;
                    const history = wall.launchId
                        ? await dbCol.walls.navigationLog(wall.wallId, wall.launchId, release._id)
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

                    schedule('backend', wall.wallId, async () => {
                        const services = Object.create(null) as Record<string, unknown>;
                        for (const [name, config] of Object.entries(release.services ?? {})) {
                            const id = runKey(release, 'service', name);
                            const s = views.get(id);
                            if (
                                s &&
                                s.release === selected.get(id) &&
                                s.contract === config.version
                            )
                                services[name] = s.value;
                        }
                        await runner.step(
                            repo,
                            release,
                            'backend',
                            wall.wallId,
                            wall.boundSlideId ?? undefined,
                            inputs.get(release.project),
                            navigation.slice(),
                            services
                        );
                    });
                }
            }
            for (const task of release.tasks)
                if (
                    stage.publishedCommitId === release._id ||
                    (targets.length && release.boundTasks?.includes(task))
                )
                    schedule('task', task, () => runner.step(repo, release, 'task', task));
        }
        if (!available() || !eligible) return;
        await previews.discover(active, nextProjects, inputs, views);
        if (!available() || !eligible) return;
        projects = nextProjects;
        selected = nextSelected;
        for (const [id, s] of views) if (selected.get(id) !== s.release) views.delete(id);
        for (const id of seenRemote.keys()) if (!active.has(id)) seenRemote.delete(id);
        for (const id of standby.keys()) if (!selected.has(id)) standby.delete(id);
        for (const id of warm.keys()) if (!selected.has(id)) warm.delete(id);
        for (const id of inputs.keys()) if (!projects.has(id)) inputs.delete(id);
        jobs.clear();
        jobProjects.clear();
        for (const [id, project] of nextJobProjects) jobProjects.set(id, project);
        for (const [id, fn] of active) jobs.set(id, fn);
        runner.prune(new Set(active.keys()));
        feeds.prune(projects);
        if (selected.size) {
            const rows = await db.runs
                .find(
                    { _id: { $in: [...selected.keys()] } },
                    { readConcern: { level: 'majority' } }
                )
                .toArray();
            for (const r of rows)
                if (r.release && r.project && r.source && r.state && r.sequence)
                    snapshot({
                        type: 'checkpoint',
                        project: r.project,
                        id: r._id,
                        release: r.release,
                        source: r.source,
                        updated: r.updated?.getTime() ?? 0,
                        contract: r.contract,
                        sequence: r.sequence,
                        value: JSON.parse(r.state)?.public ?? null
                    });
        }
    }
    function clear() {
        previews.clear();
        jobs.clear();
        jobProjects.clear();
        seenRemote.clear();
        projects.clear();
        inputs.clear();
        views.clear();
        warm.clear();
        standby.clear();
        selected.clear();
        runner.prune(new Set());
        feeds.prune(new Set());
    }
    function pulse() {
        const cluster = getCluster();
        cluster?.onDrain(() => {
            routing.advertise(false);
            clear();
        });
        cluster?.workspace.listen((body, peer) => routing.receive(body, peer, hooks));
        const now = Date.now();
        if (!available()) {
            routing.advertise(false);
            clear();
            lastDiscovery = 0;
            return;
        }
        if (!checking && now >= checkedUntil) {
            checking = true;
            const budgets = Promise.all(
                budgetKeys.map(async (key) => {
                    const n = await getConfigValue('execution.' + key);
                    return [key, validBudget(n) ? n : defaults[key]] as const;
                })
            )
                .then((values) => {
                    for (const [key, value] of values) limits[key] = value;
                })
                .catch(() => console.warn('[Workspace] Retaining last execution limits'));
            void Promise.all([executionAvailable(), budgets])
                .then(([ok]) => {
                    const newlyReady = ok && !eligible;
                    if (newlyReady) lastDiscovery = 0;
                    eligible = ok;
                    checkedUntil = Date.now() + (ok ? 15000 : 2000);
                    if (newlyReady && !stopped) pulse();
                })
                .finally(() => {
                    checking = false;
                });
        }
        routing.advertise(eligible);
        if (!discovering && now - lastDiscovery >= 2000) {
            lastDiscovery = now;
            void snapshots.flush();
            void import('./wallPreview').then((m) => m.expirePreviews()).catch(() => {});
            if (eligible) {
                discovering = true;
                const starting = !jobs.size;
                void discover()
                    .then(() => {
                        if (starting && jobs.size && !stopped) pulse();
                    })
                    .catch(() => console.warn('[Workspace] Runtime reconciliation delayed'))
                    .finally(() => {
                        discovering = false;
                    });
            }
        }
        if (!eligible) {
            clear();
            void previews.publish(true).catch(() => {});
            return;
        }
        for (const project of projects)
            if (!sampling.has(project)) {
                sampling.add(project);
                void feeds
                    .sample(project)
                    .then((samples) => {
                        if (!projects.has(project)) return;
                        const first = !inputs.has(project);
                        inputs.set(project, samples);
                        if (first)
                            for (const [id, ownerProject] of jobProjects)
                                if (ownerProject === project) launch(id);
                    })
                    .catch(() => inputs.delete(project))
                    .finally(() => sampling.delete(project));
            }
        for (const id of jobs.keys()) launch(id);
        void previews.publish().catch(() => {});
    }
    const timer = setInterval(pulse, 400).unref();
    pulse();
    return async () => {
        stopped = true;
        routing.onWake(undefined);
        clearInterval(timer);
        getCluster()?.onDrain(undefined);
        getCluster()?.workspace.listen(undefined);
        routing.advertise(false);
        clear();
        feeds.stop();
        await snapshots.stop();
        while (inFlight.size || discovering || sampling.size)
            await new Promise((resolve) => setTimeout(resolve, 25));
        clear();
        // Leases this runtime held are free for the next one, not only once they expire.
        await runner.released();
    };
}
