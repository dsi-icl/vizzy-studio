import { randomBytes } from 'node:crypto';

import type { AuthContext } from '@repo/db/documents';
import { hasPermission } from '@repo/db/permissions';
import { env } from '@repo/env';
import type { ClientSession } from 'mongodb';
import * as Y from 'yjs';

import { objectStore } from '~/lib/assetStorage';
import { isAdmin } from '~/lib/authz';
import { discover, workspaceSettings } from '~/lib/workspace';
import { z } from '~/lib/zod';
import { logAudit } from '~/server/audit';
import { collections, dbCol } from '~/server/collections';
import { actorFromAuthContext, canEditProject, canPublishProject } from '~/server/projectAuthz';

import { buildRevision } from './build';
import { deployment, serviceControl } from './deployment';
import { runtimeFor } from './deploymentOverview';
import { document, editFile, merge, resolveFile } from './drafts';
import {
    validateBranch,
    pinnedFiles,
    createSourceBranch,
    commitFiles,
    gitHttp,
    history,
    limitedBody
} from './git';
import { publicationImpact } from './impact';
import { initializeWorkspace } from './initialize';
import { inputSettings } from './inputs';
import { parameters } from './parameters';
import { program, pin } from './program';
import { freeze, review } from './review';
import { startsTestRuns } from './runAccess';
import { controlTask } from './runs';
import { openWorkspace, settings, updateSettings } from './settings';
import { repository, WorkspaceError, conflict, digest, editorLimit, type Head } from './store';

const json = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
export function summary(head: Head) {
    const files = head.files
        .map((f) => ({ path: f.path, hash: f.hash, size: f.size, revision: f.revision }))
        .sort((a, b) => a.path.localeCompare(b.path));
    return {
        version: head.version,
        lastPush: head.lastPush,
        namedRef: !!head.refName,
        gitHidden: !!head.gitHidden,
        refName:
            head.refName ?? (head._id.includes(':') ? 'stage-' + head._id.split(':')[1] : 'main'),
        commit: head.commit,
        dirty: head.dirty,
        files,
        entries: discover(
            files.map((f) => f.path),
            new Map(head.files.map((f) => [f.path, f.identity]))
        )
    };
}
export async function workspaceRequest(
    request: Request,
    context: unknown,
    id: string,
    path: string,
    surface: 'workspace' | 'git' = 'workspace'
) {
    const auth = (context as { authContext?: AuthContext })?.authContext ?? {};
    const target = path.replace(/^branches\/[a-f0-9]{32}\//, '');
    if (surface === 'workspace' && target.startsWith('git/'))
        return new Response(null, { status: 404 });
    const operation = surface === 'git' ? 'git' : target.startsWith('files/') ? 'files' : target;
    let recorded = false;
    const audit = {
        record: async (session: ClientSession, details: Record<string, string | boolean> = {}) => {
            await report(new Response(), session, details);
        },
        entry: undefined as string | undefined,
        actorId: undefined as string | undefined,
        readOnly: false,
        action: operation
    };
    const response = await handleRequest(request, auth, id, path, audit, surface);
    if (!recorded || !response.ok) await report(response);
    return response;
    async function report(
        response: Response,
        session?: ClientSession,
        details?: Record<string, string | boolean>
    ) {
        const denied = response.status === 401 || response.status === 403;
        // Keep continuous reads off the audit write path. Never store bodies, query strings or Git credentials.
        if (
            session ||
            denied ||
            response.status >= 500 ||
            (!audit.readOnly &&
                ((request.method !== 'GET' && operation !== 'review') || operation === 'program'))
        ) {
            const action = /^[a-z-]{1,32}(?:\/(?:tasks|services))?$/.test(audit.action)
                ? audit.action
                : 'unknown';
            const query = new URL(request.url).searchParams;
            const entry = audit.entry ?? query.get('entry');
            const commit = query.get('commit');
            const wall = query.get('wall');
            await logAudit(
                {
                    action: 'workspace.' + action.replace('/', '.'),
                    authContext: operation === 'git' ? null : auth,
                    actorId: audit.actorId,
                    projectId: id,
                    resourceId: id,
                    resourceType: 'project',
                    outcome: denied
                        ? 'denied'
                        : response.ok
                          ? 'success'
                          : response.status >= 500
                            ? 'error'
                            : 'failure',
                    reasonCode: response.ok ? null : 'HTTP_' + response.status,
                    executionContext: {
                        request,
                        surface: 'http',
                        operation: action,
                        path:
                            surface === 'git'
                                ? '/api/projects/:projectId/git'
                                : '/api/projects/:projectId/workspace/' + action,
                        details: {
                            ...details,
                            status: response.status,
                            ...(wall && /^[a-zA-Z0-9_-]{1,128}$/.test(wall) ? { wall } : {}),
                            ...(commit && /^[a-f0-9]{24}$/.test(commit) ? { commit } : {}),
                            ...(entry &&
                            /^(application|slide|controller|element)\/[A-Za-z0-9_-]{1,96}$/.test(
                                entry
                            )
                                ? { entry }
                                : {})
                        }
                    }
                },
                session
            );
            if (session) recorded = true;
        }
    }
}
async function handleRequest(
    request: Request,
    auth: AuthContext,
    id: string,
    path: string,
    audit: {
        record: (
            session: ClientSession,
            details?: Record<string, string | boolean>
        ) => Promise<void>;
        entry?: string;
        actorId?: string;
        readOnly: boolean;
        action: string;
    },
    surface: 'workspace' | 'git'
) {
    try {
        const branch = surface === 'workspace' ? /^branches\/([a-f0-9]{32})\//.exec(path) : null;
        if (branch) path = path.slice(branch[0].length);
        const repo = repository(collections.workspace, objectStore(), id, branch?.[1]);

        const project = await dbCol.projects.findById(id);
        if (!project || project.deletedAt) return json({ error: 'Project unavailable' }, 404);
        const method = request.method;
        const tokens = collections.workspace.access;
        if (surface === 'git') {
            const basic = request.headers.get('authorization')?.match(/^Basic (.+)$/i);
            const token = basic ? Buffer.from(basic[1], 'base64').toString().split(':')[1] : '';
            const grant =
                token &&
                (await tokens.findOne({
                    _id: digest(token),
                    project: id,
                    expires: { $gt: new Date() }
                }));
            const user = grant && (await collections.users.findOne({ email: grant.email }));
            if (
                !user ||
                user.banned ||
                !(await canEditProject({ email: user.email, role: user.role ?? undefined }, id))
            )
                return new Response(null, {
                    status: 401,
                    headers: { 'WWW-Authenticate': 'Basic realm="Vizzy workspace"' }
                });
            audit.actorId = 'user:' + user.email.toLowerCase();
            let head = await openWorkspace(repo);
            if (
                !head.version &&
                method === 'GET' &&
                path === 'info/refs' &&
                new URL(request.url).searchParams.get('service') === 'git-upload-pack' &&
                !(await repo.refs()).length
            ) {
                // Git advertises refs before it can negotiate a clone. Fetch and
                // ls-remote use this same read service. Never seed receive-pack.
                try {
                    audit.action = 'initialize';
                    head = await initializeWorkspace(
                        repo,
                        head,
                        project,
                        new URL(env.VITE_BASE_URL).origin,
                        (session, source) => audit.record(session, { source, trigger: 'git' })
                    );
                } catch (error) {
                    if (!(error instanceof WorkspaceError) || error.status !== 409) throw error;
                    head = await repo.head();
                    if (!head.version && !(await repo.refs()).length) throw error;
                } finally {
                    audit.action = 'git';
                }
            }
            const { announce } = await import('./studioBus');
            return await gitHttp(repo, head, request, path, {
                by: user.email,
                changed: (next) =>
                    announce(next._id, { type: 'change', path: '', version: next.version })
            });
        }
        const actor = actorFromAuthContext(auth);
        if (method !== 'GET' && request.headers.get('x-vizzy-workspace') !== '1')
            return json({ error: 'Missing workspace header' }, 403);
        if ((path === 'program' && method === 'GET') || (path === 'call' && method === 'POST'))
            return json(await program(repo, request, auth, path === 'call', audit));
        if (!actor || !(await canEditProject(actor, id)))
            return json({ error: 'Project editor access required' }, 403);
        if (
            method === 'POST' &&
            ['freeze', 'wall-preview', 'releases'].includes(path) &&
            (!canPublishProject(actor) || auth.user?.impersonatedBy)
        )
            return json({ error: 'Publisher access required' }, 403);
        if (branch && !(await repo.head()).version)
            return json({ error: 'Unknown source branch' }, 404);
        if (path === 'recovery-key' && method === 'POST') {
            if (!auth.user || auth.device || auth.portal || auth.user.impersonatedBy)
                throw new WorkspaceError('Draft recovery locked', 403);
            audit.readOnly = true;
            const { issueRecovery } = await import('./recovery');
            return await issueRecovery(request, actor.email, id + (branch ? ':' + branch[1] : ''));
        }
        if (method === 'POST' && path === 'library-snapshot') {
            const current = await settings(repo);
            const { indexLibrary } = await import('./library');
            const media = await indexLibrary(repo, current.value.library ?? {});
            const hash = await repo.put(
                Buffer.from(JSON.stringify({ media, configVersion: current.version }))
            );
            return json({ hash });
        }
        if (method === 'POST' && path === 'library-preview') {
            const { name, input, hash } = z
                .object({
                    name: z.enum(['#assetInfo', '#assetPart', '#assetTile']),
                    input: z.object({
                        path: z.string().startsWith('library/'),
                        x: z.number().int().optional(),
                        y: z.number().int().optional(),
                        z: z.number().int().optional(),
                        prefetch: z.boolean().optional(),
                        index: z.number().int().nonnegative().optional(),
                        version: z.string().optional(),
                        variant: z
                            .union([z.literal('poster'), z.number().int().positive()])
                            .optional()
                    }),
                    hash: z.string().regex(/^[a-f0-9]{64}$/)
                })
                .parse(JSON.parse((await limitedBody(request, 2048)).toString()));
            audit.readOnly = true;
            const { readBundle } = await import('./runs');
            const { libraryCall } = await import('./library');
            const bundle = await readBundle(repo, hash);
            const current = await settings(repo);
            if (
                bundle.configVersion !== current.version ||
                !current.value.library?.[input.path] ||
                bundle.media?.[input.path]?.id !== current.value.library[input.path]
            )
                throw new WorkspaceError('Rebuild to use current library bindings', 409);
            return json(await libraryCall(repo, bundle.media, name, input));
        }
        if (method === 'GET' && path === 'branches') {
            const rows = (await repo.refs()).map(({ key, name, commit, dirty, gitHidden }) => ({
                key: key ?? '',
                name,
                commit,
                dirty,
                archived: !!gitHidden
            }));
            if (!rows.some((r) => !r.key))
                rows.unshift({ key: '', name: 'main', commit: '', dirty: false, archived: false });
            return json(
                rows.sort(
                    (a, b) => Number(!!a.key) - Number(!!b.key) || a.name.localeCompare(b.name)
                )
            );
        }
        if (method === 'GET' && path === 'pinned-source') {
            const url = new URL(request.url);
            const commit = z
                .string()
                .regex(/^[a-f0-9]{24}$/)
                .parse(url.searchParams.get('commit'));
            const pin = await collections.workspace.releases.findOne({ _id: commit, project: id });
            if (!pin) throw new WorkspaceError('Unknown project release', 404);
            return json(await pinnedFiles(repo, pin, url.searchParams.get('path')));
        }
        if (method === 'GET' && path === 'impact') {
            const params = new URL(request.url).searchParams;
            const stage = z.string().min(1).max(128).parse(params.get('stage'));
            const action = z.enum(['publish', 'unpublish']).parse(params.get('action'));
            return json(await publicationImpact(id, stage, action));
        }
        if (method === 'GET' && path === 'runtime') {
            const administrator = isAdmin(actor.role);
            const report = await deployment(
                id,
                canPublishProject(actor) && !auth.user?.impersonatedBy,
                administrator
            );
            return json(runtimeFor(report, administrator));
        }
        if (path === 'runtime/services' && method === 'POST') {
            if (!canPublishProject(actor) || auth.user?.impersonatedBy)
                return json({ error: 'Publisher access required' }, 403);
            const input = z
                .object({
                    release: z.string().regex(/^[a-f0-9]{24}$/),
                    name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
                    version: z.uuid().nullable(),
                    requestId: z.uuid(),
                    action: z.enum(['pause', 'resume', 'restart'])
                })
                .strict()
                .parse(JSON.parse((await limitedBody(request, 1024)).toString()));
            const db = collections.workspace;
            const changed = await db.client.withSession((session) =>
                session.withTransaction(
                    async () => {
                        const release = await db.releases.findOne(
                            { _id: input.release, project: id },
                            { session }
                        );
                        if (
                            !release ||
                            !Object.hasOwn(release.services ?? {}, input.name) ||
                            !(await dbCol.projects.taskStage(
                                id,
                                release.stage,
                                input.release,
                                false,
                                session,
                                true
                            ))
                        )
                            throw conflict();
                        const applied = await serviceControl(db.runs, id, input, session);
                        if (applied)
                            await audit.record(session, {
                                service: input.name,
                                release: input.release,
                                action: input.action,
                                requestId: input.requestId
                            });
                        return applied;
                    },
                    { writeConcern: { w: 'majority' } }
                )
            );
            if (!changed) audit.readOnly = true;
            return json({ changed }, changed ? 202 : 200);
        }
        const mutate = <T>(
            details: Record<string, string | boolean>,
            write: (session: ClientSession) => Promise<T>
        ) =>
            collections.workspace.client.withSession((session) =>
                session.withTransaction(
                    async () => {
                        const result = await write(session);
                        await audit.record(session, details);
                        return result;
                    },
                    { writeConcern: { w: 'majority' } }
                )
            );

        if (path === 'preview-runtime') {
            const preview = await import('./previewSession');
            const source = repo.branch ? id + ':' + repo.branch : id;
            const canControl = startsTestRuns(auth);
            const canManageInputs = hasPermission(actor, 'inputs.manage');
            if (method === 'GET')
                return json({ ...(await preview.status(source)), canControl, canManageInputs });
            if (method !== 'POST' || !canControl)
                return json(
                    { error: 'Test runs cannot be started while acting as someone else' },
                    403
                );
            const body = preview.control.parse(
                JSON.parse((await limitedBody(request, 32768)).toString())
            );
            if (
                !canManageInputs &&
                (body.action === 'sandbox' || body.action === 'reset' || body.action === 'renew') &&
                (body.action === 'sandbox' || (await preview.status(source)).mode === 'sandbox')
            )
                return json({ error: 'Input management permission required' }, 403);
            if (body.action === 'renew') {
                audit.readOnly = true;
                return json(await preview.updateSession(source, body));
            }
            return json(
                await mutate({ action: body.action, source }, (tx) =>
                    preview.updateSession(source, body, tx)
                )
            );
        }
        if (path === 'runtime/tasks' && method === 'POST') {
            if (!canPublishProject(actor) || auth.user?.impersonatedBy)
                return json({ error: 'Publisher access required' }, 403);
            const { run, controlVersion, action } = z
                .object({
                    run: z.string().regex(/^[a-f0-9]{24}:task:[A-Za-z][A-Za-z0-9_-]*$/),
                    controlVersion: z.uuid(),
                    action: z.enum(['cancel', 'restart'])
                })
                .strict()
                .parse(JSON.parse((await limitedBody(request, 1024)).toString()));
            await mutate({ run, action }, async (session) => {
                if (
                    !(await controlTask(
                        collections.workspace.runs,
                        id,
                        run,
                        controlVersion,
                        action,
                        session
                    ))
                )
                    throw conflict();
            });
            return json({ ok: true });
        }
        if (path === 'inputs') {
            const admin = hasPermission(actor, 'inputs.manage') && !auth.user?.impersonatedBy;
            let change;
            if (method === 'PUT') {
                if (!admin) return json({ error: 'Input management permission required' }, 403);
                const { name, enabled } = z
                    .object({ name: z.string(), enabled: z.boolean() })
                    .strict()
                    .parse(JSON.parse((await limitedBody(request, 256)).toString()));
                change = { name, enabled, email: actor.email };
            } else if (method !== 'GET') return json({ error: 'Method not allowed' }, 405);
            return json({
                admin,
                inputs: (change
                    ? await mutate({ name: change.name, enabled: change.enabled }, (session) =>
                          inputSettings(id, change, session)
                      )
                    : await inputSettings(id)
                ).map(({ name, enabled }) => ({
                    name,
                    enabled
                }))
            });
        }
        const base = await openWorkspace(repo);
        const file = path.startsWith('files/') ? path.slice(6) : '';
        if (method === 'GET') {
            if (path === 'preview-walls' && canPublishProject(actor) && !auth.user?.impersonatedBy)
                return json(
                    (
                        await dbCol.walls.find({
                            allowLivePreview: true,
                            boundSource: { $nin: ['signage', 'live'] }
                        })
                    ).map((w) => ({
                        wall: w.wallId,
                        name: w.name,
                        revision: w.bindingRevision ?? 0,
                        occupied: !!w.boundProjectId
                    }))
                );
            if (path === 'settings') return json(await settings(repo));
            if (path === 'backgrounds' || path === 'elements') {
                const entries = summary(base).entries.filter(
                    (e) => e.kind === (path === 'elements' ? 'element' : 'slide')
                );
                const sources = await repo.source(
                    base.files.filter((f) => entries.some((e) => e.path === f.path))
                );
                const project = path === 'elements' ? null : await dbCol.projects.findById(id);
                const usage = await Promise.all(
                    (project?.stages ?? [])
                        .filter((s) => !s.archivedAt && s.headCommitId)
                        .map(async (stage) => {
                            const head = await dbCol.commits.findById(stage.headCommitId!);
                            return head?.projectId === id
                                ? head.content.slides.flatMap((slide) =>
                                      slide.program?.kind === 'slide'
                                          ? [
                                                {
                                                    entry: slide.program.name,
                                                    stage: stage.name,
                                                    commit: stage.headCommitId,
                                                    slide: slide.name
                                                }
                                            ]
                                          : []
                                  )
                                : [];
                        })
                );
                return json({
                    version: base.version,
                    usage: usage.flat(),
                    entries: entries.map((e) => {
                        try {
                            return { ...e, fields: parameters(sources.get(e.path) ?? '', e.path) };
                        } catch (error) {
                            return { ...e, fields: {}, error: (error as Error).message };
                        }
                    })
                });
            }
            if (path === 'sessions') return json(await (await import('./live')).sessions(repo));
            if (path === 'tree') {
                if (
                    new URL(request.url).searchParams.has('recovery') &&
                    !auth.user?.impersonatedBy
                ) {
                    const account = await collections.users.findOne(
                        { email: actor.email },
                        { projection: { _id: 1 } }
                    );
                    if (account)
                        return json({
                            ...summary(base),
                            scope: digest(String(account._id) + '/' + base._id)
                        });
                }
                return json(summary(base));
            }
            if (path === 'activity') {
                const before = Number(
                    new URL(request.url).searchParams.get('before') ?? Number.MAX_SAFE_INTEGER
                );
                if (!Number.isSafeInteger(before) || before < 1)
                    throw new WorkspaceError('Invalid activity cursor');
                return json(await repo.activity(before));
            }
            if (path === 'history') return json(await history(repo, base));
            if (file) {
                const current = base.files.find((f) => f.path === file);
                // A single head snapshot also fences a restore after a remote deletion.
                if (
                    new URL(request.url).searchParams.has('review') &&
                    (!current || current.size > editorLimit)
                )
                    return json({
                        version: base.version,
                        commit: base.commit,
                        lastPush: base.lastPush,
                        movedTo: !current
                            ? base.moves?.find(
                                  (m) =>
                                      m.from === file &&
                                      base.files.some(
                                          (f) => f.path === m.to && f.size <= editorLimit
                                      )
                              )?.to
                            : undefined,
                        unavailable: current ? 'large' : 'deleted'
                    });
                const doc = await document(repo, base, file);
                try {
                    return json({
                        seed: base.commit + ':' + (current!.seed ?? current!.hash),
                        revision: current!.revision ?? current!.hash,
                        pristine: !current!.draft,
                        resolvedBy: current!.resolvedBy,
                        commit: base.commit,
                        lastPush: base.lastPush,
                        version: base.version,
                        text: doc.getText('source').toString(),
                        update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
                    });
                } finally {
                    doc.destroy();
                }
            }
        } else {
            if (path === 'token' && method === 'POST') {
                if (auth.user?.impersonatedBy)
                    return json({ error: 'Impersonation cannot issue credentials' }, 403);
                const token = randomBytes(32).toString('hex');
                await tokens.createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
                await tokens.insertOne({
                    _id: digest(token),
                    email: actor.email,
                    project: id,
                    expires: new Date(Date.now() + 3600000)
                });
                return json({ token });
            }
            if (path === 'token' && method === 'DELETE') {
                await tokens.deleteMany({ email: actor.email, project: id });
                return json({ revoked: true });
            }
            if (path === 'debug' && method === 'POST') {
                const { debugInvocation } = await import('./debug');
                return json(
                    await debugInvocation(
                        repo,
                        JSON.parse((await limitedBody(request, 128000)).toString())
                    )
                );
            }
            const raw = (await limitedBody(request)).toString();
            if (
                path === 'wall-preview' &&
                method === 'POST' &&
                canPublishProject(actor) &&
                !auth.user?.impersonatedBy
            ) {
                const input = z
                    .object({
                        wall: z.string(),
                        revision: z.number().int().nonnegative(),
                        commit: z.string().regex(/^[a-f0-9]{24}$/),
                        slide: z.string(),
                        artifact: z.string().regex(/^[a-f0-9]{64}$/),
                        token: z.string().optional()
                    })
                    .parse(JSON.parse(raw));
                return json(await (await import('./wallPreview')).previewWall(repo, base, input));
            }
            if (path === 'settings' && method === 'PUT') {
                const input = z
                    .object({ version: z.number().int().nonnegative(), value: workspaceSettings })
                    .strict()
                    .parse(JSON.parse(raw));
                return json(
                    await mutate({}, (session) =>
                        updateSettings(repo, base, input.version, input.value, actor.email, session)
                    )
                );
            }
            const body = z
                .object({
                    version: z.number().int(),
                    stageCommit: z
                        .string()
                        .regex(/^[a-f0-9]{24}$/)
                        .optional(),
                    contentRevision: z.number().int().nonnegative().optional(),
                    requestId: z.uuid().optional(),
                    artifact: z.string().optional(),
                    resolve: z.boolean().optional(),
                    revision: z.string().min(1).max(64).optional(),
                    text: z.string().optional(),
                    message: z.string().optional(),
                    update: z.string().optional()
                })
                .parse(JSON.parse(raw));
            const resolving = !!file && method === 'PUT' && body.resolve && body.text !== undefined;
            if (!(resolving && body.revision) && body.version !== base.version) throw conflict();
            if (path === 'initialize' && method === 'POST') {
                if (branch || auth.user?.impersonatedBy)
                    return json({ error: 'Initialize main as yourself' }, 403);
                return json(
                    summary(
                        await initializeWorkspace(
                            repo,
                            base,
                            project,
                            new URL(env.VITE_BASE_URL).origin,
                            (session, source) =>
                                audit.record(session, { source, trigger: 'studio' })
                        )
                    )
                );
            }
            if (path === 'branch-ref' && method === 'PUT') {
                if (!branch || auth.user?.impersonatedBy || !canPublishProject(actor))
                    return json({ error: 'Publisher access required' }, 403);
                const change = z
                    .union([
                        z.object({ version: z.number(), name: z.string() }).strict(),
                        z.object({ version: z.number(), hidden: z.boolean() }).strict()
                    ])
                    .parse(JSON.parse(raw));
                if ('name' in change) validateBranch(change.name);
                const next = await mutate(
                    {
                        branch: branch[1],
                        previous: base.refName ?? '',
                        ...('name' in change ? { name: change.name } : { hidden: change.hidden })
                    },
                    (session) => repo.changeRef(base, change, session)
                );
                (await import('./studioBus')).announce(next._id, {
                    type: 'change',
                    path: '',
                    version: next.version
                });
                return json(summary(next));
            }
            if (path === 'branches' && method === 'POST') {
                const name = z.object({ name: z.string() }).parse(JSON.parse(raw)).name;
                const created = await createSourceBranch(repo, base, name);
                return json({ key: created._id.slice(25), name });
            }

            if (path === 'review' && method === 'POST' && body.stageCommit)
                return json(await review(repo, base, body.stageCommit));
            if (
                path === 'freeze' &&
                method === 'POST' &&
                body.stageCommit &&
                body.contentRevision !== undefined &&
                canPublishProject(actor)
            )
                return json(
                    await freeze(
                        repo,
                        body.stageCommit,
                        body.contentRevision,
                        actor.email,
                        body.requestId
                    )
                );
            if (path === 'draft-build' && method === 'POST') {
                audit.readOnly = true;
                return json(await (await import('./live')).compileDraft(repo, base));
            }
            if (path === 'builds' && method === 'POST')
                return json(await buildRevision(repo, base, await settings(repo)));
            if (path === 'releases' && method === 'POST' && body.stageCommit)
                return json(
                    await pin(repo, base, auth, body.stageCommit, body.artifact, (session) =>
                        audit.record(session, { stageCommit: body.stageCommit! })
                    )
                );
            if (
                file &&
                (method === 'DELETE' ||
                    (method === 'PUT' && body.text !== undefined) ||
                    (method === 'POST' && body.update))
            ) {
                const next =
                    method === 'POST'
                        ? await merge(repo, base, file, body.update!)
                        : resolving
                          ? await resolveFile(
                                repo,
                                base,
                                file,
                                body.text!,
                                actor.email,
                                body.revision
                            )
                          : await editFile(
                                repo,
                                base,
                                file,
                                method === 'DELETE' ? null : body.text!
                            );
                (await import('./studioBus')).announce(next._id, {
                    type: 'change',
                    path: file,
                    version: next.version
                });
                return json(summary(next));
            }
            if (path === 'commits' && method === 'POST') {
                const next = await commitFiles(repo, base, body.message ?? '');
                (await import('./studioBus')).announce(next._id, {
                    type: 'change',
                    path: '',
                    version: next.version
                });
                return json(summary(next));
            }
        }
        return json({ error: 'Unknown operation' }, 404);
    } catch (e) {
        if (e instanceof WorkspaceError) return json({ error: e.message }, e.status);
        if (e instanceof SyntaxError || e instanceof z.ZodError)
            return json({ error: 'Invalid workspace data' }, 400);
        console.warn('[Workspace] Operation failed', e instanceof Error ? e.name : 'error');
        return json({ error: 'Workspace operation failed' }, 500);
    }
}
