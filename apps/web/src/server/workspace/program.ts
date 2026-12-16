import type { AuthContext } from '@repo/db/documents';
import type { ClientSession } from 'mongodb';

import { checkPrograms } from '~/lib/releaseChecks';
import { collections, dbCol } from '~/server/collections';
import { actorFromAuthContext, canEditProject, canPublishProject } from '~/server/projectAuthz';

import { buildRevision } from './build';
import { limitedBody } from './git';
import { invokeForProject } from './isolate';
import { libraryCall } from './library';
import { persistRelease } from './pin';
import { routing } from './routing';
import { publicSnapshot, readBundle, type Release } from './runs';
import { settings } from './settings';
import { editorLimit, digest, WorkspaceError, type Head, type Repository } from './store';
import { observe } from './trace';

const forbidden = () => new WorkspaceError('Program unavailable', 403);
export async function pin(
    repo: Repository,
    head: Head,
    auth: AuthContext,
    commit: string,
    artifact?: string,
    record?: (session: ClientSession) => Promise<void>
) {
    const actor = actorFromAuthContext(auth);
    if (!actor || !canPublishProject(actor) || !/^[a-f0-9]{24}$/.test(commit)) throw forbidden();
    const content = await dbCol.commits.findById(commit);
    if (
        !content ||
        content.projectId !== repo.id ||
        content.workspaceBranch !== repo.branch ||
        content.isMutableHead ||
        content.isAutoSave
    )
        throw new WorkspaceError('Select a saved, immutable stage revision');
    if (artifact) {
        const prior = await collections.workspace.releases.findOne(
            {
                _id: commit,
                project: repo.id,
                stage: content.stageId,
                artifact,
                source: head.commit
            },
            { readConcern: { level: 'majority' } }
        );
        if (prior) return prior;
    }
    const project = await dbCol.projects.findById(repo.id);
    if (
        !project ||
        project.stages.some((s) => s.publishedCommitId === commit) ||
        (await dbCol.walls.count({ boundCommitId: commit }))
    )
        throw new WorkspaceError('Choose an unpublished, inactive stage revision', 409);
    const config = await settings(repo);
    const built = await buildRevision(repo, head, config);
    if (!artifact || built.hash !== artifact)
        throw new WorkspaceError('Build changed. Preview again before pinning.', 409);
    try {
        checkPrograms(content.content, built.programs);
    } catch (error) {
        throw new WorkspaceError((error as Error).message, 422);
    }
    if (
        (await repo.head()).version !== head.version ||
        (await settings(repo)).version !== config.version
    )
        throw new WorkspaceError('Source or settings changed. Preview again.', 409);

    const release: Release = {
        _id: commit,
        project: repo.id,
        stage: content.stageId,
        source: built.commit,
        pack: head.pack,
        configVersion: config.version,
        artifact: built.hash,
        approvedBy: actor.email,
        created: new Date(),
        tasks: Object.keys(built.schedules),
        ...(config.value.services ? { services: config.value.services } : {}),
        ...(config.value.boundTasks ? { boundTasks: config.value.boundTasks } : {}),
        backend: built.programs.some((p) => p.kind === 'backend')
    };
    return persistRelease(collections.workspace, dbCol.commits, release, record);
}

export async function program(
    repo: Repository,
    request: Request,
    auth: AuthContext,
    call: boolean,
    audit: {
        record: (session: ClientSession) => Promise<void>;
        readOnly: boolean;
        action: string;
        entry?: string;
    }
) {
    const query = new URL(request.url).searchParams;
    const wall = query.get('wall') ?? '';
    const commit = query.get('commit') ?? '';
    const entry = query.get('entry');
    let continuous = query.get('continuous') === '1' && !!query.get('preview');
    let source = repo.branch ? repo.id + ':' + repo.branch : repo.id;
    const studioPreview = query.get('preview');
    let preview = studioPreview;
    const actor = actorFromAuthContext(auth);
    let hash = '';
    const db = collections.workspace;
    if (preview) {
        if (!actor || !(await canEditProject(actor, repo.id)) || !/^[a-f0-9]{64}$/.test(preview))
            throw forbidden();
        hash = preview;
    } else {
        if (
            !wall ||
            !commit ||
            !(
                (auth.device?.wallId === wall && auth.device.kind !== 'gallery') ||
                auth.portal?.wallId === wall ||
                (actor && (await canEditProject(actor, repo.id)))
            )
        )
            throw forbidden();
        const bound = await dbCol.walls.findByWallId(wall);
        if (query.has('draft') && (bound?.boundSource !== 'live' || bound.programPreview))
            throw forbidden();
        if (!bound || bound.boundProjectId !== repo.id || bound.boundCommitId !== commit)
            throw forbidden();
        if (
            auth.portal &&
            (auth.portal.revision !== bound.bindingRevision ||
                !entry?.startsWith('controller/') ||
                (auth.portal.expiresAt ?? 0) <= Date.now())
        )
            throw forbidden();
        if (
            bound.boundSource === 'live' &&
            bound.programPreview &&
            bound.allowLivePreview &&
            bound.programPreview.until > Date.now()
        ) {
            preview = hash = bound.programPreview.artifact;
        } else if (bound.boundSource === 'live' && !bound.programPreview) {
            const current = await (
                await import('./live')
            ).liveArtifact(repo.id, commit, query.get('draft'));
            if (!current) return { code: null };
            preview = hash = current;
            continuous = true;
            const head = await dbCol.commits.liveSource(repo.id, commit);
            if (!head) throw forbidden();
            source = head.branch ? repo.id + ':' + head.branch : repo.id;
        } else {
            if (!['gallery', 'signage'].includes(bound.boundSource ?? '')) throw forbidden();
            const release = await db.releases.findOne({ _id: commit, project: repo.id });
            if (!release) return { code: null };
            hash = release.artifact;
        }
    }
    const bundle = await readBundle(repo, hash);
    if (!Array.isArray(bundle.programs)) throw forbidden();
    const screen =
        bundle.programs.find(
            (p) =>
                p.kind + '/' + p.name === entry &&
                ['element', 'application', 'controller', 'slide'].includes(p.kind)
        ) ??
        (entry?.startsWith('controller/')
            ? bundle.programs.find((p) => p.kind === 'controller' && p.name === 'Project')
            : undefined);
    if (screen) audit.entry = screen.kind + '/' + screen.name;
    if (!call)
        return {
            code: screen?.code ?? null,
            draft: preview ? hash : undefined,
            defaults:
                screen?.kind === 'element'
                    ? Object.fromEntries(
                          Object.entries(screen.parameters ?? {}).map(([key, field]) => [
                              key,
                              field.default
                          ])
                      )
                    : undefined
        };
    if (!screen) throw forbidden();
    const { name, input } = JSON.parse((await limitedBody(request, 65536)).toString());
    audit.readOnly = ['#assetInfo', '#assetPart', '#assetTile', '#asset', '#public'].includes(name);
    if (!audit.readOnly)
        audit.action = name === '#dispatch' || name === '#dispatchOnce' ? 'dispatch' : 'function';
    if (
        (name === '#assetInfo' || name === '#assetPart' || name === '#assetTile') &&
        typeof input?.path === 'string' &&
        input.path.startsWith('library/')
    )
        return { result: await libraryCall(repo, bundle.media, name, input) };
    if (name === '#assetInfo') {
        const path = input?.path;
        if (
            typeof path !== 'string' ||
            !path.startsWith('assets/') ||
            bundle.assetSizes?.[path] === undefined
        )
            throw new WorkspaceError('Unknown release asset', 404);
        return {
            result: {
                source: 'git',
                partSize: editorLimit,
                name: path.split('/').pop(),
                size: bundle.assetSizes[path],
                version: hash
            }
        };
    }
    if (name === '#assetPart') {
        if (input?.version !== undefined && input.version !== hash)
            throw new WorkspaceError('Asset changed', 409);
        const path = input?.path,
            index = input?.index;
        if (
            typeof path !== 'string' ||
            !path.startsWith('assets/') ||
            !Number.isSafeInteger(index) ||
            index < 0
        )
            throw new WorkspaceError('Invalid asset request');
        const chunks =
            bundle.assetParts?.[path] ?? (bundle.assets?.[path] ? [bundle.assets[path]] : []);
        if (!chunks[index]) throw new WorkspaceError('Unknown release asset part', 404);
        return {
            result: {
                data: (await repo.read(chunks[index])).toString('base64'),
                more: index + 1 < chunks.length
            }
        };
    }
    if (name === '#asset') {
        if (
            typeof input !== 'string' ||
            !input.startsWith('assets/') ||
            !bundle.assets ||
            !Object.hasOwn(bundle.assets, input)
        )
            throw new WorkspaceError('Unknown release asset', 404);
        return { result: (await repo.read(bundle.assets[input])).toString('utf8') };
    }
    if (
        continuous &&
        preview &&
        (name === '#public' || name === '#dispatch' || name === '#dispatchOnce')
    ) {
        const target = studioPreview ? '@studio' : wall;
        const runtime = await import('./previewSession');
        if (name === '#public')
            return { result: (await runtime.previewState(source, hash, target))?.value ?? null };
        if (!bundle.programs.some((p) => p.kind === 'backend'))
            throw new WorkspaceError('Launch a backend to send commands', 409);
        if (name === '#dispatchOnce' && typeof input?.key !== 'string')
            throw new WorkspaceError('Invalid command key');
        return {
            result: await runtime.previewCommand(
                source,
                hash,
                target,
                screen.kind + '/' + screen.name,
                name === '#dispatchOnce' ? input.value : input,
                name === '#dispatchOnce' ? input.key : undefined,
                studioPreview ? (query.get('session') ?? '') : undefined
            )
        };
    }
    if (name === '#public') {
        if (preview || !bundle.programs.some((p) => p.kind === 'backend')) return { result: null };
        return { result: await publicSnapshot(db.runs, commit, wall) };
    }
    if (name === '#dispatch' || name === '#dispatchOnce') {
        if (preview || !bundle.programs.some((p) => p.kind === 'backend'))
            throw new WorkspaceError('Launch a backend to send commands', 409);
        const once = name === '#dispatchOnce';
        if (once && (typeof input?.key !== 'string' || !input.key.length || input.key.length > 128))
            throw new WorkspaceError('Invalid command key');
        const resolved = screen.kind + '/' + screen.name;
        const event = JSON.stringify({ entry: resolved, input: once ? input.value : input });
        const key = once ? digest(JSON.stringify([resolved, input.key])) : '';
        const hash = digest(event);
        if (event.length > 4096) throw new WorkspaceError('Command too large', 413);
        const queued = await db.client.withSession((session) =>
            session.withTransaction(
                async () => {
                    const result = await db.runs.updateOne(
                        {
                            _id: commit + ':backend:' + wall,
                            'commands.31': { $exists: false },
                            ...(once ? { 'receipts.key': { $ne: key } } : {}),
                            $expr: { $gt: ['$until', '$$NOW'] }
                        },
                        {
                            $push: {
                                commands: event,
                                ...(once
                                    ? { receipts: { $each: [{ key, hash }], $slice: -128 } }
                                    : {})
                            }
                        },
                        { session }
                    );
                    if (result.matchedCount) await audit.record(session);
                    return result;
                },
                { writeConcern: { w: 'majority' } }
            )
        );
        if (!queued.matchedCount && once) {
            const previous = await db.runs.findOne(
                { _id: commit + ':backend:' + wall, 'receipts.key': key },
                { projection: { receipts: 1 }, readConcern: { level: 'majority' } }
            );
            const receipt = previous?.receipts?.find((r) => r.key === key);
            if (receipt && receipt.hash !== hash)
                throw new WorkspaceError(
                    'Command key was already used for a different payload',
                    409
                );
            if (receipt) return { result: { queued: true } };
        }
        if (!queued.matchedCount) throw new WorkspaceError('Backend busy or starting', 503);
        routing.send({ type: 'wake', id: commit + ':backend:' + wall });
        return { result: { queued: true } };
    }
    const fn = bundle.programs.find((p) => p.kind === 'function' && p.name === name);
    if (!fn) throw new WorkspaceError('Unknown function', 404);
    const state = preview ? null : await db.runs.findOne({ _id: commit + ':backend:' + wall });
    const tasks: Record<string, unknown> = {};
    if (!preview) {
        const names = Object.keys(bundle.schedules);
        const prefix = commit + ':task:';
        if (names.length)
            for (const task of await db.runs
                .find({ _id: { $in: names.map((n) => prefix + n) } })
                .toArray()) {
                tasks[task._id.slice(prefix.length)] = JSON.parse(task.state ?? 'null');
            }
    }
    return {
        result: await routing.route(
            {
                project: repo.id,
                artifact: hash,
                name,
                wall: preview ? 'preview' : wall,
                args: [input, JSON.parse(state?.state ?? 'null'), tasks]
            },
            () =>
                invokeForProject(
                    repo.id,
                    fn.code,
                    observe(db.journal, repo.id, fn, hash, preview ? 'preview' : wall),
                    input,
                    JSON.parse(state?.state ?? 'null'),
                    tasks
                )
        )
    };
}
