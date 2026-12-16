import {
    GitBranchIcon,
    GitCommitIcon,
    ClockCounterClockwiseIcon,
    SidebarSimpleIcon,
    FilePlusIcon,
    FilesIcon,
    ImagesIcon,
    DotsThreeIcon,
    CodeIcon,
    TerminalWindowIcon,
    GitForkIcon,
    XIcon,
    PlayIcon,
    CheckCircleIcon,
    CalendarBlankIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, useBlocker } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';

import { PreviewRuntime, usePreviewRuntime } from '~/components/PreviewRuntime';
import { People, StudioLive, useDraft, useStudioLink } from '~/components/StudioLive';
import { StudioPreview } from '~/components/StudioPreview';
import { WorkspaceAssets } from '~/components/WorkspaceAssets';
import { WorkspaceDebug } from '~/components/WorkspaceDebug';
import { WorkspaceGit } from '~/components/WorkspaceGit';
import type { Session } from '~/lib/studioLink';
import type { StudioLink } from '~/lib/studioLink';
import { kinds, scaffold, type Kind } from '~/lib/workspace';
import { workspace, type SourceBranch, type Tree } from '~/lib/workspaceClient';
import { projectQueryOptions, commitsQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/code')({ component: Code });
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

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
type Sync = 'Opening' | 'Saved draft' | 'Saving' | 'Offline' | 'Editor unavailable' | 'Conflict';
function Editor({
    link,
    id,
    path,
    status,
    refresh
}: {
    id: string;
    path: string;
    link: StudioLink;
    status: (s: Sync) => void;
    refresh: (saved?: Tree) => void;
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
        const updates: Uint8Array[] = [];
        let reconcile = true;
        const remote = {};
        const awareness = new Awareness(doc);
        let detach: (() => void) | undefined;
        let inFlight = false,
            rerun = false;
        function queue() {
            if (disposed) return;
            if (inFlight) {
                rerun = true;
                return;
            }
            clearTimeout(timeout);
            timeout = setTimeout(sync, 90);
        }
        link.onDocument = queue;
        const file = 'files/' + path;
        const warn = (e: BeforeUnloadEvent) => {
            if (local !== saved) e.preventDefault();
        };
        window.addEventListener('beforeunload', warn);
        async function sync() {
            if (disposed || inFlight) return;
            inFlight = true;
            try {
                if (reconcile || !close || local === saved) {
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
                    reconcile = false;
                }
                if (!close) {
                    const modules = await Promise.all([
                        import('@codemirror/view'),
                        import('@codemirror/lang-javascript'),
                        import('y-codemirror.next'),
                        import('codemirror'),
                        import('~/lib/studioEditor')
                    ]).catch(() => null);
                    if (disposed || !host.current) return;
                    // Chromium caches a rejected module import for this document.
                    // Only offer a reload before the editor can contain local changes.
                    if (!modules) {
                        status('Editor unavailable');
                        return;
                    }
                    const [
                        { EditorView, keymap },
                        { javascript },
                        { yCollab, yUndoManagerKeymap },
                        { basicSetup },
                        { studioEditor }
                    ] = modules;
                    const text = doc.getText('source');
                    detach = link.attach(path, seed, awareness);
                    const tools = studioEditor(path);
                    const view = new EditorView({
                        parent: host.current,
                        doc: text.toString(),
                        extensions: [
                            keymap.of(yUndoManagerKeymap),
                            tools.extensions,
                            basicSetup,
                            javascript({ typescript: true, jsx: true }),
                            yCollab(text, awareness),
                            EditorView.theme({
                                '&': { height: '100%', fontSize: '14px' },
                                '.cm-scroller': { overflow: 'auto' }
                            })
                        ]
                    });
                    tools.attach(view);
                    close = () => {
                        tools.close();
                        view.destroy();
                    };
                    doc.on('update', (update, origin) => {
                        if (origin !== remote) {
                            updates.push(update);
                            local++;
                            queue();
                            status('Saving');
                        }
                    });
                }
                if (local !== saved) {
                    const batch = local;
                    const count = updates.length;
                    const tree = await link.save(path, version, Y.mergeUpdates(updates));
                    updates.splice(0, count);
                    if (disposed) return;
                    saved = batch;
                    version = tree.version;
                    notify.current(tree);
                }
                status(local === saved ? 'Saved draft' : 'Saving');
            } catch (e) {
                if (disposed) return;
                if ((e as { status?: number }).status === 404) {
                    status('Conflict');
                    return;
                }
                reconcile = true;
                if ((e as { status?: number }).status === 409) {
                    rerun = true;
                    status('Saving');
                } else status('Offline');
            }
            inFlight = false;
            if (!disposed)
                timeout = setTimeout(
                    sync,
                    rerun ? 90 : local === saved ? (link.bus.ready ? 5500 : 1700) : 400
                );
            rerun = false;
        }
        status('Opening');
        void sync();
        return () => {
            disposed = true;
            window.removeEventListener('beforeunload', warn);
            clearTimeout(timeout);
            link.onDocument = undefined;
            detach?.();
            close?.();
            awareness.destroy();
            doc.destroy();
        };
    }, [id, path, status, link]);
    return (
        <div ref={host} className="min-h-48 flex-1 overflow-hidden bg-background text-foreground" />
    );
}

const panels = {
    branches: 'Source branches',
    create: 'New file',
    clone: 'Develop locally',
    history: 'Commit history',
    commit: 'Commit changes',
    file: 'File actions',
    assets: 'Linked media',
    build: 'Preview and release'
};
type Panel = keyof typeof panels;
function PanelDialog({
    panel,
    close,
    children
}: {
    panel: Panel;
    close: () => void;
    children: React.ReactNode;
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const d = ref.current!;
        d.showModal();
        return () => d.close();
    }, []);
    return (
        <dialog
            ref={ref}
            aria-labelledby="code-panel-title"
            onCancel={close}
            className={
                'fixed inset-0 m-auto max-h-[90dvh] w-[94vw] overflow-y-auto rounded-xl border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40 ' +
                (['clone', 'build', 'assets'].includes(panel) ? 'max-w-5xl' : 'max-w-lg')
            }
        >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-background px-5 py-3">
                <h3 className="text-base font-semibold" id="code-panel-title">
                    {panels[panel]}
                </h3>
                <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
                    <XIcon />
                </Button>
            </div>
            <div className="space-y-4 p-5 text-sm">{children}</div>
        </dialog>
    );
}
function Code() {
    const { projectId } = Route.useParams();
    const requestedBranch =
        typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('branch')
            : null;
    const branch =
        requestedBranch && /^[a-f0-9]{32}$/.test(requestedBranch) ? requestedBranch : null;
    const id = branch ? projectId + ':' + branch : projectId;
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
    const [panel, setPanel] = useState<Panel | null>(null);
    const [collapsed, setCollapsed] = useState(false);
    const [unsaved, setUnsaved] = useState(false);
    useBlocker({
        shouldBlockFn: () =>
            unsaved && !window.confirm('Changes have not reached Studio. Leave and discard them?'),
        enableBeforeUnload: false
    });

    const load = async (saved?: Tree) => {
        const next = saved ?? (await workspace<Tree>(id, 'tree'));
        setTree((old) => (!old || old.version <= next.version ? next : old));
    };
    useEffect(() => {
        void workspace<Tree>(id, 'tree')
            .then((tree) => {
                setTree((old) => (old && old.version > tree.version ? old : tree));
                if (new URLSearchParams(window.location.search).get('git') === '1')
                    setPanel('clone');
                const requested = new URLSearchParams(window.location.search).get('file');
                const entry = new URLSearchParams(window.location.search).get('entry');
                const match = tree.entries.find((e) => e.kind + '/' + e.name === entry);
                if (match) setPath(match.path);
                if (requested && tree.files.some((f) => f.path === requested)) setPath(requested);
            })
            .catch((err) => setProblem(err.message));
    }, [id]);
    useEffect(() => {
        if (panel !== 'clone' && panel !== 'branches' && tree?.version !== 0) return;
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
    }, [panel, projectId, id, tree?.version]);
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
    function changeRef(change: { name: string } | { hidden: boolean }) {
        if (!tree) return;
        void action(async () => {
            const next = await workspace<Tree>(id, 'branch-ref', 'PUT', {
                version: tree.version,
                ...change
            });
            setTree(next);
            setNewRef('');
            setRefs(await workspace<SourceBranch[]>(projectId, 'branches'));
        });
    }
    const preview = tree?.entries.find(
        (e) => e.path === path && ['slide', 'application', 'element', 'controller'].includes(e.kind)
    );
    const { link, people } = useStudioLink(id, () => void load().catch(() => {}));
    const draft = useDraft(id, tree?.entries.length ? tree.version : undefined);
    const [hiddenError, hideError] = useState<number>();
    const showError = !!draft.error && hiddenError !== tree?.version;
    const hasBackend =
        tree?.entries.some((e) => e.kind === 'backend' || e.kind === 'service') ?? false;
    const runtime = usePreviewRuntime(id, hasBackend);
    const { refetch: refreshRuntime } = runtime;
    useEffect(() => {
        if (!link || !hasBackend) return;
        return link.watchPreview(() => void refreshRuntime());
    }, [link, hasBackend, refreshRuntime]);
    const [checkpoints] = useState(() => new Map<string, unknown>());
    const [session, setSession] = useState<Session>();
    const [auto, setAuto] = useState(true);
    const blocked = busy || (!!path && sync !== 'Saved draft');
    function open(file: string) {
        setUnsaved(false);
        setSync('Opening');
        setPath(file);
        setGeneration((g) => g + 1);
        setArtifact('');
    }
    const updateStatus = useCallback((sync: Sync) => {
        setSync(sync);
        if (sync === 'Saving') setUnsaved(true);
        else if (sync === 'Saved draft') setUnsaved(false);
    }, []);
    const singleton = ['application', 'controller', 'backend'].includes(kind);

    const mainStage = project.stages.find((s) => s.id === project.defaultStageId);
    const published = mainStage?.publishedCommitId;
    const current = tree?.refName ?? 'main';
    if (!tree) return <output>{problem || 'Loading project code…'}</output>;
    const initialize = () =>
        void action(async () => {
            const initialized = await workspace<Tree>(id, 'initialize', 'POST', {
                version: tree.version
            });
            setTree(initialized);
            setHistory([]);
            setPanel(null);
            open('elements/Welcome.tsx');
            toast.success('Created the first commit on main');
        });
    const close = () => {
        setPanel(null);
        setProblem('');
        setNewRef('');
    };
    const error = problem && (
        <p role="alert" className="rounded border border-destructive p-3 break-words">
            {problem}
        </p>
    );
    const branchButton = (
        <Button
            size="sm"
            variant="outline"
            aria-label={'Manage branches: ' + current}
            title={current}
            onClick={() => setPanel('branches')}
        >
            <GitBranchIcon />
            <span className="max-w-[min(11rem,35vw)] truncate">{current}</span>
            {tree?.gitHidden ? ' (hidden)' : ''}
        </Button>
    );
    const createButton = (
        <Button size="sm" variant="outline" disabled={blocked} onClick={() => setPanel('create')}>
            <FilePlusIcon />
            New file
        </Button>
    );
    const assetsButton = (
        <Button size="sm" variant="ghost" onClick={() => setPanel('assets')}>
            <ImagesIcon />
            Linked media
        </Button>
    );
    const tasks = (
        <a
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-muted hover:underline"
            href={
                '/quarry/projects/' +
                projectId +
                '/runtime' +
                (branch ? '?branch=' + branch : '') +
                '#settings'
            }
        >
            <CalendarBlankIcon size={16} />
            Task settings ↗
        </a>
    );
    const starter =
        !!tree &&
        refs.length === 1 &&
        !refs[0]?.key &&
        !tree.version &&
        !tree.commit &&
        !tree.files.length &&
        !tree.dirty &&
        !branch;

    return (
        <section
            aria-label="Project code"
            className="flex h-full min-h-96 min-w-0 flex-col gap-2 text-sm"
        >
            {!panel && error}
            {!starter && link && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <StudioLive
                        onSelect={setSession}
                        link={link}
                        entry={preview ? preview.kind + '/' + preview.name : undefined}
                    />
                    {tree.entries.length > 0 && (
                        <div className="flex items-center gap-2 text-xs">
                            {hasBackend && (
                                <PreviewRuntime
                                    key={id}
                                    runtime={runtime}
                                    disabled={
                                        blocked || !draft.hash || !!draft.error || draft.updating
                                    }
                                />
                            )}
                            <output className="w-52 truncate text-right" aria-live="polite">
                                {draft.updating ? (
                                    'Updating preview…'
                                ) : draft.error ? (
                                    <button
                                        type="button"
                                        aria-expanded={showError}
                                        title="Toggle compiler error"
                                        className="cursor-pointer underline underline-offset-2"
                                        onClick={() =>
                                            hideError(showError ? tree?.version : undefined)
                                        }
                                    >
                                        {draft.hash
                                            ? 'Showing last working preview'
                                            : 'Preview failed'}
                                    </button>
                                ) : draft.hash ? (
                                    'Preview ready'
                                ) : (
                                    ''
                                )}
                            </output>
                            {preview && (
                                <Button variant="ghost" size="xs" onClick={() => setAuto(!auto)}>
                                    {auto ? 'Hide preview' : 'Show preview'}
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            )}
            {starter ? (
                <div className="mx-auto my-auto w-full max-w-3xl py-6">
                    <h3 className="text-xl font-semibold tracking-tight">
                        Add code to your presentation
                    </h3>
                    <p className="mt-2 text-muted-foreground">
                        Start with a Welcome element and a local preview. Your slides stay unchanged
                        until you add the element and publish.
                    </p>
                    <div className="my-6 grid gap-4 sm:grid-cols-2">
                        <div className="flex flex-col items-start gap-3 rounded-xl border bg-background p-6 shadow-sm">
                            <CodeIcon size={28} />
                            <h4 className="font-semibold">Work in your browser</h4>
                            <p className="mb-2 flex-1 text-muted-foreground">
                                Create the first commit on main and open the example in the shared
                                editor.
                            </p>
                            <Button disabled={blocked} onClick={initialize}>
                                Edit in Studio
                            </Button>
                        </div>
                        <div className="flex flex-col items-start gap-3 rounded-xl border bg-background p-6 shadow-sm">
                            <TerminalWindowIcon size={28} />
                            <h4 className="font-semibold">Use your own editor</h4>
                            <p className="mb-2 flex-1 text-muted-foreground">
                                Get the Git URL and preview commands. The first clone creates the
                                same commit.
                            </p>
                            <Button variant="outline" onClick={() => setPanel('clone')}>
                                Develop locally
                            </Button>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-muted-foreground">Start without the example</span>
                        {createButton}
                        {assetsButton}
                    </div>
                </div>
            ) : (
                <>
                    <div className="flex min-h-96 flex-1 flex-col overflow-hidden rounded-xl border bg-background">
                        <div className="flex flex-wrap items-center gap-1 border-b p-2">
                            <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={collapsed ? 'Show files' : 'Hide files'}
                                aria-expanded={!collapsed}
                                title="Toggle file explorer"
                                onClick={() => setCollapsed(!collapsed)}
                            >
                                <SidebarSimpleIcon />
                            </Button>
                            {branchButton}
                            <People list={people} />
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() =>
                                    action(async () => {
                                        setHistory(await workspace<string[]>(id, 'history'));
                                        setPanel('history');
                                    })
                                }
                            >
                                <ClockCounterClockwiseIcon />
                                History
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setPanel('clone')}>
                                <GitForkIcon />
                                Clone
                            </Button>
                            <output className="ml-auto flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
                                {sync === 'Saved draft' && !!path && (
                                    <CheckCircleIcon size={15} className="text-emerald-600" />
                                )}
                                {path ? sync : tree.dirty ? 'Uncommitted changes' : ''}
                            </output>
                            <Button
                                size="sm"
                                disabled={blocked || !tree.dirty}
                                variant={tree.dirty ? 'default' : 'outline'}
                                onClick={() => setPanel('commit')}
                            >
                                <GitCommitIcon />
                                Commit changes
                            </Button>
                            <Button
                                size="sm"
                                title={
                                    tree.dirty
                                        ? 'Inspect this draft. Commit changes before pinning a release.'
                                        : 'Build the committed code for preview'
                                }
                                disabled={
                                    blocked ||
                                    ((!draft.hash || draft.updating || !!draft.error) &&
                                        (tree.dirty || !tree.commit))
                                }
                                onClick={() =>
                                    action(async () => {
                                        if (tree.dirty || !tree.commit) {
                                            setArtifact(draft.hash!);
                                            setPanel('build');
                                            return;
                                        }
                                        const build = await workspace<{ hash: string }>(
                                            id,
                                            'builds',
                                            'POST',
                                            {
                                                version: tree!.version
                                            }
                                        );
                                        setArtifact(build.hash);
                                        setPanel('build');
                                    })
                                }
                            >
                                <PlayIcon /> {preview ? 'Preview & release' : 'Test & release'}
                            </Button>
                        </div>
                        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
                            {!collapsed && (
                                <aside
                                    className="flex max-h-52 shrink-0 flex-col border-b bg-muted/20 md:max-h-none md:w-64 md:border-r md:border-b-0"
                                    aria-label="File explorer"
                                >
                                    <div className="flex items-center justify-between p-2">
                                        <strong className="flex items-center gap-2 pl-1">
                                            <FilesIcon />
                                            Files{' '}
                                            <span className="text-xs font-normal text-muted-foreground">
                                                {tree.files.length}
                                            </span>
                                        </strong>
                                        {createButton}
                                    </div>
                                    <div className="min-h-0 flex-1 space-y-1 overflow-auto px-2 pb-2">
                                        {tree?.files.map((f) => {
                                            const entry = tree.entries.find(
                                                (e) => e.path === f.path
                                            );
                                            return (
                                                <button
                                                    type="button"
                                                    disabled={blocked || f.size > 256_000}
                                                    title={
                                                        f.size > 256_000
                                                            ? 'Update large files through Git'
                                                            : undefined
                                                    }
                                                    key={f.path}
                                                    className="block w-full rounded p-2 text-left break-all hover:bg-muted aria-pressed:bg-muted aria-pressed:ring-1 aria-pressed:ring-border aria-pressed:ring-inset"
                                                    aria-pressed={path === f.path}
                                                    onClick={() => {
                                                        open(f.path);
                                                        if (
                                                            window.matchMedia('(max-width: 767px)')
                                                                .matches
                                                        )
                                                            setCollapsed(true);
                                                    }}
                                                >
                                                    {entry && (
                                                        <span className="block font-medium">
                                                            {names[entry.kind]} · {entry.name}
                                                        </span>
                                                    )}
                                                    <People
                                                        list={people.filter(
                                                            (p) => p.path === f.path
                                                        )}
                                                    />
                                                    <code className="text-xs text-muted-foreground">
                                                        {f.path}
                                                    </code>
                                                    {f.size > 256_000 && (
                                                        <small className="block">
                                                            Git only · {Math.ceil(f.size / 1000)} kB
                                                        </small>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <div className="flex flex-wrap items-start gap-1 border-t p-2 md:flex-col">
                                        {assetsButton}
                                        {tasks}
                                    </div>
                                </aside>
                            )}
                            <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
                                {showError && (
                                    <div
                                        role="alert"
                                        className="absolute inset-x-2 bottom-2 z-10 flex max-h-24 items-start gap-2 rounded-md border border-destructive/40 bg-popover p-2 text-popover-foreground shadow-md"
                                    >
                                        <pre className="max-h-20 min-w-0 flex-1 overflow-auto text-xs wrap-anywhere whitespace-pre-wrap">
                                            {draft.error}
                                        </pre>
                                        <Button size="xs" onClick={draft.retry}>
                                            Retry preview
                                        </Button>
                                        <Button
                                            size="icon-xs"
                                            variant="ghost"
                                            aria-label="Dismiss compiler error"
                                            onClick={() => hideError(tree?.version)}
                                        >
                                            <XIcon />
                                        </Button>
                                    </div>
                                )}
                                {path ? (
                                    <>
                                        <div className="flex items-center gap-2 border-b bg-muted/20 px-3 py-1.5">
                                            <code
                                                className="min-w-0 flex-1 truncate text-xs"
                                                title={path}
                                            >
                                                {path}
                                            </code>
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
                                                size="icon-sm"
                                                variant="ghost"
                                                aria-label="File actions"
                                                onClick={() => setPanel('file')}
                                            >
                                                <DotsThreeIcon weight="bold" />
                                            </Button>
                                        </div>
                                        {sync === 'Editor unavailable' && (
                                            <div role="alert" className="p-4">
                                                The editor failed to download. Check your
                                                connection, then reload this page.{' '}
                                                <Button onClick={() => window.location.reload()}>
                                                    Reload editor
                                                </Button>
                                            </div>
                                        )}
                                        {link && (
                                            <Editor
                                                link={link}
                                                key={id + generation + path}
                                                id={id}
                                                path={path}
                                                status={updateStatus}
                                                refresh={(saved) =>
                                                    void load(saved).catch(() => {})
                                                }
                                            />
                                        )}
                                    </>
                                ) : (
                                    <div className="grid min-h-48 flex-1 place-content-center justify-items-center gap-2 px-5 text-center">
                                        <CodeIcon size={32} className="text-muted-foreground" />
                                        <h3 className="text-base font-semibold">
                                            {tree.files.length ? 'Open a file' : 'Create a file'}
                                        </h3>
                                        <p className="max-w-xs text-muted-foreground">
                                            {tree.files.length
                                                ? 'Select a file in the explorer to edit the shared draft.'
                                                : 'Add an element, slide or backend to this branch.'}
                                        </p>
                                        {collapsed && (
                                            <Button
                                                variant="outline"
                                                onClick={() => setCollapsed(false)}
                                            >
                                                Show explorer
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </div>
                            {auto && preview && (
                                <div className="min-h-36 shrink-0 overflow-hidden border-l md:min-h-0 md:w-1/3">
                                    {draft.hash && (
                                        <StudioPreview
                                            session={session}
                                            key={path}
                                            project={id}
                                            continuous={runtime.data?.generation}
                                            preview={
                                                runtime.data?.rejected === draft.hash &&
                                                runtime.data.active
                                                    ? runtime.data.active
                                                    : draft.hash
                                            }
                                            entry={preview.kind + '/' + preview.name}
                                        />
                                    )}
                                </div>
                            )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                            <span title={tree.commit}>
                                Last commit{' '}
                                <code className="text-foreground" data-git-variable>
                                    {tree.commit.slice(0, 8) || 'None'}
                                </code>
                            </span>
                            <span>
                                {tree.dirty
                                    ? 'Draft differs from commit'
                                    : tree.commit
                                      ? 'No pending changes'
                                      : 'No changes'}
                            </span>
                            <a
                                href={'/quarry/projects/' + projectId + '/commits'}
                                className="ml-auto hover:underline"
                                title={published ?? undefined}
                            >
                                Default stage ·{' '}
                                {published ? 'Published ' + published.slice(-8) : 'Unpublished'} ↗
                            </a>
                        </div>
                    </div>
                </>
            )}

            {panel && (
                <PanelDialog panel={panel} close={close}>
                    {error}
                    {panel === 'clone' && (
                        <WorkspaceGit
                            refs={refs}
                            projectId={projectId}
                            tree={tree}
                            blocked={blocked}
                            action={action}
                            initialize={initialize}
                        />
                    )}
                    {panel === 'branches' && (
                        <div className="flex flex-wrap items-center gap-3 [&_input]:w-full [&_label]:w-full [&_select]:max-w-full">
                            <label>
                                Source branch{' '}
                                <select
                                    className="mt-1 block w-full rounded border bg-background p-2"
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
                                        <option value={branch ?? ''}>
                                            {tree?.refName ?? 'main'}
                                        </option>
                                    )}
                                    {refs.map((r) => {
                                        // The versioned head wins over an older branch-list response.
                                        const selected = r.key === (branch ?? '');
                                        return (
                                            <option key={r.key} value={r.key}>
                                                {selected ? current : r.name}
                                                {(selected ? tree.dirty : r.dirty)
                                                    ? ' · draft'
                                                    : ''}
                                            </option>
                                        );
                                    })}
                                </select>
                            </label>
                            <p className="w-full break-all text-muted-foreground">
                                {tree.dirty
                                    ? 'Commit changes before branching.'
                                    : tree.commit
                                      ? 'Create a branch from ' +
                                        current +
                                        ' at ' +
                                        tree.commit.slice(0, 10) +
                                        '.'
                                      : 'Create the first commit before branching.'}
                            </p>
                            <label htmlFor="branch-name">New source branch</label>
                            <input
                                id="branch-name"
                                className="rounded border p-1"
                                placeholder="feat/chart"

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
                                                await workspace<SourceBranch>(
                                                    id,
                                                    'branches',
                                                    'POST',
                                                    {
                                                        version: tree!.version,
                                                        name: newRef
                                                    }
                                                )
                                            ).key
                                        )
                                    )
                                }
                            >
                                Branch from commit
                            </Button>
                            {tree?.namedRef && (
                                <>
                                    <Button
                                        variant="outline"
                                        disabled={blocked || !newRef || newRef === tree.refName}
                                        onClick={() => changeRef({ name: newRef })}
                                    >
                                        Rename branch
                                    </Button>
                                    <Button
                                        variant="outline"
                                        disabled={blocked}
                                        onClick={() => changeRef({ hidden: !tree.gitHidden })}
                                    >
                                        {tree.gitHidden ? 'Restore in Git' : 'Hide from Git'}
                                    </Button>
                                    {tree.gitHidden && (
                                        <span className="text-sm">
                                            Hidden from Git. Studio and pinned releases keep this
                                            source.
                                        </span>
                                    )}
                                </>
                            )}

                            <p className="text-xs text-muted-foreground">
                                Renaming or hiding a Git branch keeps its Studio history and
                                published releases intact.
                            </p>
                        </div>
                    )}
                    {panel === 'create' && (
                        <div className="flex flex-col gap-3">
                            <label htmlFor="entry-type">File type</label>
                            <select
                                id="entry-type"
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
                                <label className="grid gap-2">
                                    {kind === 'file' ? 'File path' : 'Entry name'}
                                    <input
                                        className="rounded border p-2"

                                        placeholder={
                                            kind === 'file' ? 'shared/util.ts' : 'PopulationChart'
                                        }
                                        value={name}
                                        onChange={(e) => setName(e.target.value)}
                                    />
                                </label>
                            )}
                            <p className="text-muted-foreground">
                                This adds a file to the shared draft on{' '}
                                <code className="break-all">{current}</code>. It will be included in
                                your next commit.
                            </p>
                            <Button
                                disabled={blocked || (!singleton && !name.trim())}
                                onClick={() =>
                                    action(async () => {
                                        const entry =
                                            kind === 'file'
                                                ? { path: name, text: '' }
                                                : scaffold(kind, singleton ? 'Project' : name);
                                        if (tree!.files.some((f) => f.path === entry.path))
                                            throw Error('This file already exists');
                                        setTree(
                                            await workspace<Tree>(
                                                id,
                                                'files/' + entry.path,
                                                'PUT',
                                                {
                                                    version: tree!.version,
                                                    text: entry.text
                                                }
                                            )
                                        );
                                        setName('');
                                        close();
                                        setCollapsed(
                                            window.matchMedia('(max-width: 767px)').matches
                                        );
                                        open(entry.path);
                                    })
                                }
                            >
                                Create file
                            </Button>
                        </div>
                    )}
                    {panel === 'file' && (
                        <>
                            <code className="block break-all">{path}</code>
                            <p>
                                Deletion changes the shared draft. Existing commits and releases
                                keep the file.
                            </p>
                            <Button
                                variant="destructive"
                                disabled={blocked}
                                onClick={() =>
                                    action(async () => {
                                        if (!confirm('Delete ' + path + '?')) return;
                                        setTree(
                                            await workspace<Tree>(id, 'files/' + path, 'DELETE', {
                                                version: tree!.version
                                            })
                                        );
                                        open('');
                                        close();
                                    })
                                }
                            >
                                Delete file
                            </Button>
                        </>
                    )}
                    {panel === 'assets' && (
                        <>
                            <p>
                                Link library media by path. Media files stay outside Git and
                                releases pin their versions.
                            </p>
                            <WorkspaceAssets id={id} tree={tree} changed={() => setArtifact('')} />
                        </>
                    )}
                    {panel === 'history' && (
                        <>
                            <p className="break-all">
                                Recent commits on <strong>{current}</strong>
                            </p>
                            {history.length ? (
                                <ol className="divide-y font-mono text-xs">
                                    {history.map((h) => (
                                        <li key={h} className="py-3 break-all">
                                            {h}
                                        </li>
                                    ))}
                                </ol>
                            ) : (
                                <p>No commits yet.</p>
                            )}
                        </>
                    )}
                    {panel === 'commit' && (
                        <div className="flex flex-col gap-3">
                            <p className="break-words">
                                Commit all shared draft changes to <strong>{current}</strong>,
                                including edits by collaborators. The published stage stays
                                unchanged.
                            </p>
                            <input
                                className="min-w-40 flex-1 rounded border p-2"
                                aria-label="Commit message"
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
                                        close();
                                    })
                                }
                            >
                                Commit all
                            </Button>
                        </div>
                    )}
                    {panel === 'build' && (
                        <>
                            <p>
                                {tree.dirty
                                    ? 'Testing draft code. Commit changes to pin a release.'
                                    : 'Preview or pin this build. Publish separately in Stages.'}
                            </p>
                            {artifact && (
                                <>
                                    <p>
                                        {tree.dirty
                                            ? 'Draft'
                                            : 'Built revision ' + tree.commit.slice(0, 8)}{' '}
                                        · {artifact.slice(0, 12)}
                                    </p>
                                    {tree?.entries.some(
                                        (e) =>
                                            e.path === path &&
                                            ['backend', 'service', 'task', 'function'].includes(
                                                e.kind
                                            )
                                    ) && (
                                        <WorkspaceDebug
                                            checkpoints={checkpoints}
                                            persistent={tree.entries.some(
                                                (e) =>
                                                    e.path === path &&
                                                    ['backend', 'service'].includes(e.kind)
                                            )}
                                            key={artifact + path}
                                            id={id}
                                            artifact={artifact}
                                            path={path}
                                        />
                                    )}
                                    {preview && (
                                        <div className="aspect-video overflow-hidden rounded border">
                                            <StudioPreview
                                                session={session}
                                                project={id}
                                                preview={artifact}
                                                entry={preview.kind + '/' + preview.name}
                                            />
                                        </div>
                                    )}
                                    <div className="flex flex-wrap gap-2">
                                        <select
                                            className="max-w-full rounded border bg-background p-2"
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
                                            className="max-w-full rounded border bg-background p-2"
                                            aria-label="Stage revision"
                                            value={stageCommit}
                                            onChange={(e) => setStageCommit(e.target.value)}
                                        >
                                            <option value="">Choose saved stage revision</option>
                                            {commits
                                                .filter(
                                                    (c) =>
                                                        c.workspaceBranch ===
                                                            (branch ?? undefined) &&
                                                        !c.isMutableHead &&
                                                        !c.isAutoSave &&
                                                        !project.stages.some(
                                                            (s) => s.publishedCommitId === c.id
                                                        )
                                                )
                                                .map((c) => (
                                                    <option key={c.id} value={c.id}>
                                                        {c.id.slice(-8)} · {c.message}
                                                    </option>
                                                ))}
                                        </select>
                                        <Button
                                            disabled={
                                                blocked ||
                                                tree.dirty ||
                                                !tree.commit ||
                                                !stageCommit
                                            }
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
                        </>
                    )}
                </PanelDialog>
            )}
        </section>
    );
}
