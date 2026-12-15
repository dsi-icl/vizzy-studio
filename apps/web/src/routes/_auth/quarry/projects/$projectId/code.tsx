import { Button } from '@repo/ui/components/button';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { WorkspaceAssets } from '~/components/WorkspaceAssets';
import { WorkspaceDebug } from '~/components/WorkspaceDebug';
import { WorkspaceFrame } from '~/components/WorkspaceFrame';
import { WorkspaceGit } from '~/components/WorkspaceGit';
import { WorkspaceSchedules } from '~/components/WorkspaceSchedules';
import { kinds, scaffold, type Kind } from '~/lib/workspace';
import { workspace, type SourceBranch, type Tree } from '~/lib/workspaceClient';
import { projectQueryOptions, commitsQueryOptions } from '~/server/projects.queries';
import type { diagnostics } from '~/server/workspace/diagnostics';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/code')({ component: Code });
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function encode(bytes: Uint8Array) {
    let str = '';
    for (let i = 0; i < bytes.length; i += 8192)
        str += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(str);
}

type RuntimeReport = Awaited<ReturnType<typeof diagnostics>> & {
    media?: { processing: number; queued: number; indexing: number; retry: number; failed: number };
};
function RuntimePanel({ id }: { id: string }) {
    const { data, error, refetch } = useQuery({
        queryKey: ['workspace-runtime', id],
        queryFn: () => workspace<RuntimeReport>(id, 'runtime'),
        refetchInterval: 5000
    });
    if (error) return <p role="alert">Could not load runtime activity.</p>;
    if (!data) return <p>Loading runtime activity…</p>;
    const { limits, recent } = data;
    const time = (value: number | null) =>
        value === null ? '—' : new Date(value).toLocaleString();
    return (
        <section
            aria-label="Runtime activity"
            className="space-y-2 overflow-x-auto rounded border p-3 text-sm"
        >
            <h3 className="font-medium">Runtime activity · latest 50 leases</h3>
            <p>
                Per project on each gateway · {limits.backend} wall backends and {limits.request}{' '}
                concurrent tasks or function calls. Each guest gets up to one CPU and 256 MiB, with{' '}
                {limits.budgetMs / 1000} seconds per exchange. Requests allow {limits.input} bytes
                in and {limits.output} bytes out. Guests have no direct network access.
            </p>
            <h3 className="font-medium">Guest console · latest 32 calls with output</h3>
            <p>Shared with project editors for up to one hour. Avoid logging sensitive data.</p>
            <div className="max-h-64 overflow-auto rounded bg-muted p-2 font-mono text-xs">
                {!data.events.length
                    ? 'No guest output yet.'
                    : data.events.map((event, i) => (
                          <div className="border-b py-1" key={event.at + '-' + i}>
                              <div>
                                  {time(event.at)} · {event.path} · {event.target} ·{' '}
                                  {event.artifact.slice(0, 12)}
                              </div>
                              <pre className="break-all whitespace-pre-wrap">
                                  {event.logs.join('\n')}
                              </pre>
                              {event.exception && (
                                  <p className="break-all text-destructive">
                                      {event.location} {event.exception}
                                  </p>
                              )}
                          </div>
                      ))}
            </div>
            {data.media && (
                <section aria-label="Media processing">
                    <h3 className="font-medium">Unindexed project uploads</h3>
                    <p>
                        {data.media.processing} processing · {data.media.queued} queued ·{' '}
                        {data.media.indexing} indexing · {data.media.retry} waiting to retry ·{' '}
                        {data.media.failed} failed tiling
                    </p>
                </section>
            )}
            <h3 className="font-medium">Leases</h3>
            {!recent.length ? (
                <p>No leases recorded yet.</p>
            ) : (
                <table className="w-full text-left text-xs">
                    <thead>
                        <tr>
                            {[
                                'Release / service',
                                'Lease',
                                'Last checkpoint',
                                'Resumes',
                                'Last failure'
                            ].map((h) => (
                                <th key={h} className="p-2">
                                    {h}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {recent.map((r) => (
                            <tr key={r.id} className="border-t">
                                <td className="p-2 font-mono">
                                    {r.id}
                                    {r.source && (
                                        <div>
                                            VFS {r.source} · Release {r.release} · Generation{' '}
                                            {r.generation}
                                        </div>
                                    )}
                                    {r.controlVersion && (
                                        <div>
                                            {r.status} · {r.progress ?? 0}%{' '}
                                            <Button
                                                size="xs"
                                                variant="outline"
                                                onClick={async () => {
                                                    const action =
                                                        r.status === 'cancelled'
                                                            ? 'restart'
                                                            : 'cancel';
                                                    if (
                                                        action === 'cancel' &&
                                                        !window.confirm(
                                                            'Discard this task checkpoint and stop this schedule until restarted? Saved records remain.'
                                                        )
                                                    )
                                                        return;
                                                    try {
                                                        await workspace(
                                                            id,
                                                            'runtime/tasks',
                                                            'POST',
                                                            {
                                                                run: r.id,
                                                                controlVersion: r.controlVersion,
                                                                action
                                                            }
                                                        );
                                                    } catch (e) {
                                                        window.alert((e as Error).message);
                                                    } finally {
                                                        void refetch();
                                                    }
                                                }}
                                            >
                                                {r.status === 'cancelled'
                                                    ? 'Restart'
                                                    : 'Cancel schedule'}
                                            </Button>
                                        </div>
                                    )}
                                </td>
                                <td>
                                    {r.status === 'cancelled'
                                        ? 'Stopped'
                                        : r.active
                                          ? 'Held'
                                          : r.error
                                            ? 'Retry due ' + time(r.due)
                                            : r.id.includes(':task:')
                                              ? 'Next due ' + time(r.due)
                                              : 'Inactive'}
                                    {r.active && (
                                        <div>
                                            {r.workerNode ?? 'Unnamed worker'} · expires{' '}
                                            {time(r.expires)}
                                        </div>
                                    )}
                                    {r.pending > 0 && <div>{r.pending} pending commands</div>}
                                </td>
                                <td>
                                    {time(r.updated)}{' '}
                                    {r.durationMs !== null && '· ' + r.durationMs + ' ms'}
                                </td>
                                <td>
                                    {r.recoveries} {r.resumed && time(r.resumed)}
                                </td>
                                <td>
                                    {r.lastFailure
                                        ? r.lastFailure +
                                          ' · ' +
                                          time(r.failedAt) +
                                          ' (' +
                                          r.failures +
                                          ' total)'
                                        : '—'}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
}
const names = {
    element: 'Element',
    slide: 'Slide',
    application: 'Project screen',
    controller: 'Controller',
    service: 'Persistent service',
    backend: 'Backend',
    function: 'Function',
    task: 'Task',
    file: 'Source file'
};
type Sync = 'Opening' | 'Saved draft' | 'Saving' | 'Offline' | 'Conflict';
function Editor({
    id,
    path,
    status,
    refresh
}: {
    id: string;
    path: string;
    status: (s: Sync) => void;
    refresh: () => void;
}) {
    const host = useRef<HTMLDivElement>(null);
    const notify = useRef(refresh);
    useEffect(() => {
        notify.current = refresh;
    }, [refresh]);
    useEffect(() => {
        let disposed = false,
            local = 0,
            saved = 0,
            seed = '',
            version = -1;
        let close: (() => void) | undefined;
        let timeout: ReturnType<typeof setTimeout>;
        const doc = new Y.Doc();
        const remote = {};
        const file = 'files/' + path;
        const warn = (e: BeforeUnloadEvent) => {
            if (local !== saved) e.preventDefault();
        };
        window.addEventListener('beforeunload', warn);
        async function sync() {
            try {
                const data = await workspace<{ update: string; version: number; seed: string }>(
                    id,
                    file
                );
                if (disposed) return;
                if (seed !== data.seed && seed) {
                    status('Conflict');
                    return;
                }
                if (version !== data.version) {
                    Y.applyUpdate(doc, decode(data.update), remote);
                    if (version >= 0) notify.current();
                    version = data.version;
                }
                seed = data.seed;
                if (!close) {
                    const [
                        { EditorView, keymap },
                        { javascript },
                        { yCollab, yUndoManagerKeymap },
                        { basicSetup }
                    ] = await Promise.all([
                        import('@codemirror/view'),
                        import('@codemirror/lang-javascript'),
                        import('y-codemirror.next'),
                        import('codemirror')
                    ]);
                    if (disposed || !host.current) return;
                    const text = doc.getText('source');
                    const view = new EditorView({
                        parent: host.current,
                        doc: text.toString(),
                        extensions: [
                            keymap.of(yUndoManagerKeymap),
                            basicSetup,
                            javascript({ typescript: true, jsx: true }),
                            yCollab(text, null),
                            EditorView.theme({
                                '&': { height: '100%', fontSize: '14px' },
                                '.cm-scroller': { overflow: 'auto' }
                            })
                        ]
                    });
                    close = () => view.destroy();
                    doc.on('update', (_update, origin) => {
                        if (origin !== remote) {
                            local++;
                            status('Saving');
                        }
                    });
                }
                if (local !== saved) {
                    const batch = local;
                    const tree = await workspace<Tree>(id, file, 'POST', {
                        version,
                        update: encode(Y.encodeStateAsUpdate(doc))
                    });
                    if (disposed) return;
                    saved = batch;
                    version = tree.version;
                    notify.current();
                }
                status(local === saved ? 'Saved draft' : 'Saving');
            } catch (e) {
                if (disposed) return;
                if ((e as { status?: number }).status === 404) {
                    status('Conflict');
                    return;
                }
                status('Offline');
            }
            if (!disposed) timeout = setTimeout(sync, local === saved ? 1700 : 400);
        }
        status('Opening');
        void sync();
        return () => {
            disposed = true;
            window.removeEventListener('beforeunload', warn);
            clearTimeout(timeout);
            close?.();
            doc.destroy();
        };
    }, [id, path, status]);
    return <div ref={host} className="h-[52vh] min-h-80 overflow-hidden bg-white text-slate-900" />;
}

function Code() {
    const { projectId } = Route.useParams();
    const branch =
        typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('branch')
            : null;
    const id = branch && /^[a-f0-9]{32}$/.test(branch) ? projectId + ':' + branch : projectId;
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const [stage, setStage] = useState(project.defaultStageId);
    const { data: commits } = useSuspenseQuery(commitsQueryOptions(projectId, stage));
    const [stageCommit, setStageCommit] = useState('');
    const [tree, setTree] = useState<Tree>();
    const [path, setPath] = useState('');
    const [kind, setKind] = useState<Kind | 'file'>('element');
    const [name, setName] = useState('');
    const [message, setMessage] = useState('');
    const [sync, setSync] = useState<Sync>('Opening');
    const [generation, setGeneration] = useState(0);
    const [runtime, setRuntime] = useState(false);
    const [history, setHistory] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [artifact, setArtifact] = useState('');
    const [problem, setProblem] = useState('');
    const [refs, setRefs] = useState<SourceBranch[]>([]);
    const [newRef, setNewRef] = useState('');
    function switchRef(key: string) {
        window.location.assign(
            '/quarry/projects/' + projectId + '/code' + (key ? '?branch=' + key : '')
        );
    }
    const [showAssets, setShowAssets] = useState(false);
    const [git, setGit] = useState<boolean>();
    const showGit =
        git ?? (!!tree && new URLSearchParams(window.location.search).get('git') === '1');
    const load = async () => {
        const next = await workspace<Tree>(id, 'tree');
        setTree((old) => (!old || old.version <= next.version ? next : old));
    };
    useEffect(() => {
        void workspace<Tree>(id, 'tree')
            .then((tree) => {
                setTree(tree);
                const requested = new URLSearchParams(window.location.search).get('file');
                if (requested && tree.files.some((f) => f.path === requested)) setPath(requested);
            })
            .catch((err) => setProblem(err.message));
    }, [id]);
    useEffect(() => {
        if (!showGit) return;
        const refresh = () => {
            void workspace<SourceBranch[]>(projectId, 'branches')
                .then(setRefs)
                .catch(() => setProblem('Cannot load branches'));
            // A clone in a terminal can create the first commit while this panel is open.
            if (tree?.version === 0) {
                void workspace<Tree>(id, 'tree')
                    .then((next) => setTree((old) => (old?.version === 0 ? next : old)))
                    .catch((err) => setProblem(err.message));
            }
        };
        refresh();
        window.addEventListener('focus', refresh);
        return () => window.removeEventListener('focus', refresh);
    }, [showGit, projectId, id, tree?.version]);
    async function action(f: () => Promise<void>) {
        setBusy(true);
        setProblem('');
        try {
            await f();
        } catch (e) {
            setProblem((e as Error).message);
            await load().catch(() => {});
        } finally {
            setBusy(false);
        }
    }
    const preview = tree?.entries.find(
        (e) => e.path === path && ['slide', 'application', 'element', 'controller'].includes(e.kind)
    );
    const blocked = busy || (!!path && sync !== 'Saved draft');
    function open(file: string) {
        setSync('Opening');
        setPath(file);
        setGeneration((g) => g + 1);
        setArtifact('');
    }
    const singleton = ['application', 'controller', 'backend'].includes(kind);
    return (
        <section className="space-y-3 text-sm">
            {problem && (
                <p role="alert" className="rounded border border-destructive p-3">
                    {problem}
                </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
                <label>
                    Source branch{' '}
                    <select
                        className="rounded border bg-background p-1"
                        aria-label="Source branch"
                        disabled={blocked}
                        value={branch ?? ''}
                        onFocus={() =>
                            void workspace<SourceBranch[]>(projectId, 'branches')
                                .then(setRefs)
                                .catch(() => setProblem('Cannot load branches'))
                        }
                        onChange={(e) => switchRef(e.target.value)}
                    >
                        {!refs.length && (
                            <option value={branch ?? ''}>{tree?.refName ?? 'main'}</option>
                        )}
                        {refs.map((r) => (
                            <option key={r.name} value={r.key}>
                                {r.name}
                                {r.dirty ? ' · draft' : ''}
                            </option>
                        ))}
                    </select>
                </label>
                <input
                    className="rounded border p-1"
                    placeholder="feat/chart"
                    aria-label="New source branch"
                    value={newRef}
                    onChange={(e) => setNewRef(e.target.value)}
                />
                <Button
                    variant="outline"
                    disabled={blocked || !tree?.commit || tree.dirty || !newRef}
                    onClick={() =>
                        action(async () =>
                            switchRef(
                                (
                                    await workspace<SourceBranch>(id, 'branches', 'POST', {
                                        version: tree!.version,
                                        name: newRef
                                    })
                                ).key
                            )
                        )
                    }
                >
                    Branch from commit
                </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <select
                    aria-label="New entry type"
                    className="rounded border bg-background p-2"
                    value={kind}
                    onChange={(e) => setKind(e.target.value as typeof kind)}
                >
                    {[...kinds, 'file' as const].map((k) => (
                        <option key={k} value={k}>
                            {names[k]}
                        </option>
                    ))}
                </select>
                {!singleton && (
                    <input
                        className="rounded border p-2"
                        aria-label="Entry name"
                        placeholder={kind === 'file' ? 'shared/util.ts' : 'PopulationChart'}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                    />
                )}
                <Button
                    disabled={!tree || blocked}
                    onClick={() =>
                        action(async () => {
                            const entry =
                                kind === 'file'
                                    ? { path: name, text: '' }
                                    : scaffold(kind, singleton ? 'Project' : name);
                            if (tree!.files.some((f) => f.path === entry.path))
                                throw Error('This file already exists');
                            setTree(
                                await workspace<Tree>(id, 'files/' + entry.path, 'PUT', {
                                    version: tree!.version,
                                    text: entry.text
                                })
                            );
                            setName('');
                            open(entry.path);
                        })
                    }
                >
                    Create
                </Button>
                <Button
                    variant="outline"
                    className="ml-auto"
                    aria-expanded={showGit}
                    onClick={() => setGit(!showGit)}
                >
                    Git access
                </Button>
                <Button
                    variant="outline"
                    aria-expanded={showAssets}
                    onClick={() => setShowAssets(!showAssets)}
                >
                    Code assets
                </Button>
                <Button
                    variant="outline"
                    onClick={() =>
                        action(async () =>
                            setHistory(
                                history.length ? [] : await workspace<string[]>(id, 'history')
                            )
                        )
                    }
                >
                    History
                </Button>
                <Button
                    variant="outline"
                    aria-expanded={runtime}
                    onClick={() => setRuntime(!runtime)}
                >
                    Runtime
                </Button>
            </div>
            {showAssets && tree && (
                <WorkspaceAssets
                    key={'assets:' + id}
                    id={id}
                    tree={tree}
                    changed={() => setArtifact('')}
                />
            )}
            {runtime && <RuntimePanel key={'runtime:' + id} id={id} />}
            {showGit && tree && (
                <WorkspaceGit
                    refs={refs}
                    key={'git:' + id}
                    projectId={projectId}
                    tree={tree}
                    blocked={blocked}
                    action={action}
                    initialize={() =>
                        void action(async () => {
                            const initialized = await workspace<Tree>(id, 'initialize', 'POST', {
                                version: tree.version
                            });
                            setTree(initialized);
                            setHistory([]);
                            setGit(false);
                            open('elements/Welcome.tsx');
                            toast.success('Created the first commit on main');
                        })
                    }
                />
            )}
            {tree && (
                <WorkspaceSchedules
                    key={'schedule:' + id}
                    project={id}
                    services={tree.entries.filter((e) => e.kind === 'service').map((e) => e.name)}
                    tasks={tree.entries.filter((e) => e.kind === 'task').map((e) => e.name)}
                    changed={() => setArtifact('')}
                />
            )}
            {history.length > 0 && (
                <ol className="max-h-40 overflow-auto rounded border p-3 font-mono">
                    {history.map((h) => (
                        <li key={h}>{h}</li>
                    ))}
                </ol>
            )}
            <div className="grid overflow-hidden rounded-lg border md:grid-cols-[15rem_minmax(0,1fr)]">
                <aside className="space-y-2 overflow-auto border-r bg-muted/30 p-3">
                    <div className="mb-3 flex items-center justify-between gap-2">
                        <strong>Files</strong>
                        <span className="rounded bg-muted px-2 font-mono text-xs">
                            {tree?.files.length ?? 0}
                        </span>
                    </div>
                    {tree?.files.map((f) => {
                        const entry = tree.entries.find((e) => e.path === f.path);
                        return (
                            <button
                                type="button"
                                disabled={blocked || f.size > 256_000}
                                title={
                                    f.size > 256_000 ? 'Update large files through Git' : undefined
                                }
                                key={f.path}
                                className="block w-full rounded p-2 text-left break-all hover:bg-muted aria-pressed:bg-accent"
                                aria-pressed={path === f.path}
                                onClick={() => open(f.path)}
                            >
                                {entry && (
                                    <span className="block font-medium">
                                        {names[entry.kind]} · {entry.name}
                                    </span>
                                )}
                                <code className="text-xs text-muted-foreground">{f.path}</code>
                                {f.size > 256_000 && (
                                    <small className="block">
                                        Git only · {Math.ceil(f.size / 1000)} kB
                                    </small>
                                )}
                            </button>
                        );
                    })}
                </aside>
                <div className="min-w-0">
                    {path ? (
                        <>
                            <div className="flex flex-wrap items-center gap-2 border-b p-2">
                                <code>{path}</code>
                                <span className="ml-auto text-muted-foreground">{sync}</span>
                                {sync === 'Conflict' && (
                                    <Button
                                        onClick={() => {
                                            if (
                                                confirm(
                                                    'Copy any local edits first. Reload the remote version?'
                                                )
                                            ) {
                                                open(path);
                                                void load();
                                            }
                                        }}
                                    >
                                        Reload file
                                    </Button>
                                )}
                                <Button
                                    variant="outline"
                                    disabled={blocked}
                                    onClick={() =>
                                        action(async () => {
                                            if (!confirm('Delete ' + path + '?')) return;
                                            setTree(
                                                await workspace<Tree>(
                                                    id,
                                                    'files/' + path,
                                                    'DELETE',
                                                    { version: tree!.version }
                                                )
                                            );
                                            open('');
                                        })
                                    }
                                >
                                    Delete
                                </Button>
                            </div>
                            <Editor
                                key={id + generation + path}
                                id={id}
                                path={path}
                                status={setSync}
                                refresh={() => void load().catch(() => {})}
                            />
                        </>
                    ) : (
                        <div className="grid min-h-80 place-content-center p-8 text-center">
                            <h3 className="text-xl font-semibold">
                                {tree?.files.length ? 'Open a file' : 'Create your first element'}
                            </h3>
                            <p className="mt-2 max-w-sm text-muted-foreground">
                                Elements fit onto existing slides. Slides fill the stage. Project
                                code and services can span slides.
                            </p>
                            {tree && !tree.commit && !tree.files.length && !showGit && (
                                <Button
                                    className="mx-auto mt-4"
                                    variant="outline"
                                    onClick={() => setGit(true)}
                                >
                                    Set up repository
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <code>
                    {tree?.refName ?? 'main'} · {tree?.commit.slice(0, 8) || 'No commits'}
                    {tree?.dirty ? ' · Changes' : ''}
                </code>
                <input
                    className="min-w-40 flex-1 rounded border p-2"
                    placeholder="Describe this revision"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                />
                <Button
                    disabled={blocked || !tree?.dirty || !message.trim()}
                    onClick={() =>
                        action(async () => {
                            setTree(
                                await workspace<Tree>(id, 'commits', 'POST', {
                                    version: tree!.version,
                                    message
                                })
                            );
                            setMessage('');
                            open(path);
                            setHistory([]);
                        })
                    }
                >
                    Commit all
                </Button>
                <Button
                    variant="outline"
                    disabled={blocked || tree?.dirty || !tree?.commit}
                    onClick={() =>
                        action(async () => {
                            const build = await workspace<{ hash: string }>(id, 'builds', 'POST', {
                                version: tree!.version
                            });
                            setArtifact(build.hash);
                        })
                    }
                >
                    Build
                </Button>
            </div>
            {artifact && !tree?.dirty && (
                <>
                    <p>
                        Built revision {tree?.commit.slice(0, 8)} · {artifact.slice(0, 12)}
                    </p>
                    {tree?.entries.some(
                        (e) =>
                            e.path === path &&
                            ['backend', 'service', 'task', 'function'].includes(e.kind)
                    ) && (
                        <WorkspaceDebug
                            key={artifact + path}
                            id={id}
                            artifact={artifact}
                            path={path}
                        />
                    )}
                    {preview && (
                        <div className="aspect-video overflow-hidden rounded border">
                            <WorkspaceFrame
                                project={id}
                                preview={artifact}
                                entry={preview.kind + '/' + preview.name}
                            />
                        </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <select
                            className="rounded border bg-background p-2"
                            aria-label="Stage"
                            value={stage}
                            onChange={(e) => {
                                setStage(e.target.value);
                                setStageCommit('');
                            }}
                        >
                            {project.stages.map((s) => (
                                <option key={s.id} value={s.id}>
                                    {s.name}
                                </option>
                            ))}
                        </select>
                        <select
                            className="max-w-xs rounded border bg-background p-2"
                            aria-label="Stage revision"
                            value={stageCommit}
                            onChange={(e) => setStageCommit(e.target.value)}
                        >
                            <option value="">Choose saved stage revision</option>
                            {commits
                                .filter(
                                    (c) =>
                                        c.workspaceBranch === (branch ?? undefined) &&
                                        !c.isMutableHead &&
                                        !c.isAutoSave &&
                                        !project.stages.some((s) => s.publishedCommitId === c.id)
                                )
                                .map((c) => (
                                    <option key={c.id} value={c.id}>
                                        {c.id.slice(-8)} · {c.message}
                                    </option>
                                ))}
                        </select>
                        <Button
                            disabled={blocked || !stageCommit}
                            onClick={() =>
                                action(async () => {
                                    if (
                                        !confirm(
                                            'Permanently pin this code to the chosen stage revision? Publishing enables scheduled tasks and, on the default stage, replaces the project’s active services.'
                                        )
                                    )
                                        return;
                                    await workspace(id, 'releases', 'POST', {
                                        version: tree!.version,
                                        stageCommit,
                                        artifact
                                    });
                                    toast.success(
                                        'Code pinned. Use Stages to publish this revision.'
                                    );
                                })
                            }
                        >
                            Pin release
                        </Button>
                    </div>
                </>
            )}
        </section>
    );
}
