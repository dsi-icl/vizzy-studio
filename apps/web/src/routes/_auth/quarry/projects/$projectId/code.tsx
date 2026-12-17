import {
    GitBranchIcon,
    GitCommitIcon,
    ClockCounterClockwiseIcon,
    SidebarSimpleIcon,
    FilePlusIcon,
    ImagesIcon,
    TrashIcon,
    CodeIcon,
    TerminalWindowIcon,
    XIcon,
    PlayIcon,
    CheckCircleIcon,
    CalendarBlankIcon
} from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import {
    ResizablePanel,
    ResizablePanelGroup,
    ResizableHandle
} from '@repo/ui/components/resizable';
import { preferences } from '@repo/ui/lib/browser-storage';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, useBlocker } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDefaultLayout } from 'react-resizable-panels';
import { toast } from 'sonner';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';

import { PreviewRuntime, usePreviewRuntime } from '~/components/PreviewRuntime';
import { SourceExplorer, NewSource } from '~/components/SourceExplorer';
import { People, StudioLive, useDraft, useStudioLink } from '~/components/StudioLive';
import { StudioPreview } from '~/components/StudioPreview';
import { WorkspaceActivity } from '~/components/WorkspaceActivity';
import { WorkspaceAssets } from '~/components/WorkspaceAssets';
import { WorkspaceChanges, snapshot, type Change } from '~/components/WorkspaceChanges';
import { WorkspaceDebug } from '~/components/WorkspaceDebug';
import { WorkspaceGit } from '~/components/WorkspaceGit';
import { DraftVault } from '~/lib/draftVault';
import {
    keepDraft,
    claimCopy,
    clearDraft,
    localCopies,
    markOpen,
    type StoredDraft
} from '~/lib/localDrafts';
import { watchRecoveryLock } from '~/lib/recoverySession';
import type { Session } from '~/lib/studioLink';
import type { StudioLink } from '~/lib/studioLink';
import { workspace, type SourceBranch, type Tree } from '~/lib/workspaceClient';
import { projectQueryOptions, commitsQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/code')({ component: Code });
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

type Sync = 'Opening' | 'Saved draft' | 'Saving' | 'Offline' | 'Editor unavailable' | 'Conflict';
function Editor({
    link,
    id,
    path,
    status,
    vault,
    draftKey,
    changed,
    refresh
}: {
    id: string;
    path: string;
    link: StudioLink;
    status: (s: Sync) => void;
    vault?: DraftVault;
    draftKey: string;
    changed: (change: Change) => void;
    refresh: (saved?: Tree) => void;
}) {
    const scope = vault?.scope;
    const host = useRef<HTMLDivElement>(null);
    const onChange = useRef(changed);
    onChange.current = changed;
    const notify = useRef(refresh);
    useEffect(() => {
        notify.current = refresh;
    }, [refresh]);
    useEffect(() => {
        let disposed = false,
            local = 0,
            saved = 0,
            seed = '',
            pristine = false,
            before = '',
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
        const warn = (e: BeforeUnloadEvent) => {
            if (local !== saved) e.preventDefault();
        };
        window.addEventListener('beforeunload', warn);
        async function sync() {
            if (disposed || inFlight) return;
            inFlight = true;
            try {
                if (reconcile || !close || local === saved) {
                    const data = await snapshot(id, path);
                    if (disposed) return;
                    // A push to another file leaves an immutable blob's initial Yjs IDs intact.
                    // A compacted draft, even with identical text, has a new item history.
                    const compatible =
                        !data.unavailable &&
                        pristine &&
                        data.pristine &&
                        seed.split(':')[1] === data.seed.split(':')[1];
                    if (data.unavailable || (seed && seed !== data.seed && !compatible)) {
                        const text = doc.getText('source').toString();
                        const pending = local !== saved && text !== data.text && text !== before;
                        // Stop accepting input before handing the snapshot to React.
                        close?.();
                        close = undefined;
                        detach?.();
                        detach = undefined;
                        onChange.current({
                            path,
                            before,
                            local: pending ? text : undefined,
                            incoming: data
                        });
                        return;
                    }
                    if (seed && seed !== data.seed && close) {
                        detach?.();
                        detach = link.attach(path, data.seed, awareness);
                    }
                    before = data.text;
                    pristine = data.pristine;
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
                            if (scope && vault)
                                void keepDraft(vault, {
                                    scope,
                                    key: draftKey,
                                    path,
                                    before,
                                    local: text.toString()
                                }).catch(storageFailure);
                            queue();
                            status('Saving');
                        }
                    });
                }
                if (local !== saved) {
                    const batch = local;
                    const count = updates.length;
                    const submitted = doc.getText('source').toString();
                    const tree = await link.save(path, version, Y.mergeUpdates(updates));
                    updates.splice(0, count);
                    if (disposed) return;
                    before = submitted;
                    pristine = false;
                    saved = batch;
                    if (scope && vault) {
                        if (local === saved) void clearDraft(draftKey).catch(storageFailure);
                        else
                            void keepDraft(vault, {
                                scope,
                                key: draftKey,
                                path,
                                before,
                                local: doc.getText('source').toString()
                            }).catch(storageFailure);
                    }
                    version = tree.version;
                    notify.current(tree);
                }
                status(local === saved ? 'Saved draft' : 'Saving');
            } catch (e) {
                if (disposed) return;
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
    }, [id, path, status, link, scope, vault, draftKey]);
    return (
        <div ref={host} className="min-h-48 flex-1 overflow-hidden bg-background text-foreground" />
    );
}

const panels = {
    branches: 'Source branches',
    clone: 'Develop locally',
    history: 'Commit history',
    commit: 'Commit changes',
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
// The default storage argument reads localStorage during server rendering.
// Keep resizing usable when the browser also disallows persistent storage.
const panelStorage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem(key) {
        try {
            return preferences.getItem(key) ?? null;
        } catch {
            return null;
        }
    },
    setItem(key, value) {
        try {
            preferences.setItem(key, value);
        } catch {
            /* Session-only layout. */
        }
    }
};

function storageFailure() {
    toast.warning('Local recovery unavailable. Download unsent edits before leaving.', {
        id: 'draft-storage'
    });
}
function Code() {
    const { projectId } = Route.useParams();
    const [locked, setLocked] = useState(false);
    const lock = useCallback(() => setLocked(true), []);
    useEffect(() => watchRecoveryLock(lock), [lock]);
    if (locked)
        return (
            <section className="m-auto space-y-3 text-center">
                <h2>Code editor locked</h2>
                <p>Reopen Studio to verify your session before continuing.</p>
                <Button onClick={() => location.reload()}>Reopen Studio</Button>
            </section>
        );
    return <CodeWorkspace key={projectId} lock={lock} />;
}
function CodeWorkspace({ lock }: { lock: () => void }) {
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
    const [startingFile, startFile] = useState(false);
    const [message, setMessage] = useState('');
    const [sync, setSync] = useState<Sync>('Opening');
    const [generation, setGeneration] = useState(0);
    const [vault, setVault] = useState<DraftVault>();
    const scope = vault?.scope;
    const [recoveryProblem, setRecoveryProblem] = useState('');
    const [draftKey, setDraftKey] = useState<string>(() => crypto.randomUUID());
    const [copies, setCopies] = useState<StoredDraft[]>([]);
    useEffect(() => markOpen(draftKey), [draftKey]);
    useEffect(() => {
        if (!vault) return;
        let active = true,
            loaded = 0,
            checking = false;
        const check = async () => {
            if (checking || !active) return;
            checking = true;
            try {
                await vault.refresh();
                if (active && vault.available && vault.generation !== loaded) {
                    const { copies: rows, locked } = await localCopies(vault);
                    if (active && vault.available) {
                        loaded = vault.generation;
                        setCopies(rows);
                        setRecoveryProblem(
                            locked
                                ? 'Some drafts could not be unlocked or upgraded. Older copies may still be unencrypted on this device.'
                                : ''
                        );
                    }
                }
            } catch {
                if (active && !loaded)
                    setRecoveryProblem(
                        'Encrypted recovery unavailable. Close older Studio tabs and check your connection. Download unsent edits before leaving.'
                    );
            } finally {
                checking = false;
            }
        };
        void check();
        const resume = () => {
            if (!document.hidden) void check();
        };
        const timer = setInterval(check, 30000);
        window.addEventListener('focus', resume);
        window.addEventListener('online', resume);
        document.addEventListener('visibilitychange', resume);
        return () => {
            active = false;
            clearInterval(timer);
            window.removeEventListener('focus', resume);
            window.removeEventListener('online', resume);
            document.removeEventListener('visibilitychange', resume);
            vault.close();
        };
    }, [vault]);
    const [change, setChange] = useState<Change>();
    const resolving = change?.local !== undefined;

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
            unsaved &&
            !window.confirm('Changes have not reached Studio. Leave without sharing them?'),
        enableBeforeUnload: resolving
    });

    const load = async (saved?: Tree) => {
        const next = saved ?? (await workspace<Tree>(id, 'tree'));
        setTree((old) => (!old || old.version <= next.version ? next : old));
    };
    useEffect(() => {
        void workspace<Tree & { scope?: string }>(id, 'tree?recovery=1')
            .then((tree) => {
                if (tree.scope) setVault(new DraftVault(id, tree.scope, lock));
                else setRecoveryProblem('Local recovery is disabled for this session.');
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
            if (!panel) toast.error((e as Error).message);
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
    const lastSeen = useRef<number>(-1);
    useEffect(() => {
        if (!tree) return;
        const push = tree.lastPush;
        if (push && lastSeen.current >= 0 && push.version > lastSeen.current) {
            toast.info(
                push.by +
                    ' pushed ' +
                    push.commit.slice(0, 8) +
                    ' to ' +
                    (tree.refName ?? 'main') +
                    '.'
            );
            setHistory([]);
            setArtifact('');
        }
        lastSeen.current = tree.version;
    }, [tree]);
    useEffect(() => {
        // Catch missed relays even when no document is open or autosave is paused.
        if (path && !resolving) return; // The open editor checks its document version.
        const timer = setInterval(() => {
            if (!document.hidden) void load().catch(() => {});
        }, 5500);
        return () => clearInterval(timer);
    }, [id, path, resolving]);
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
    const showPreview = auto && !!preview;
    const { defaultLayout, onLayoutChanged } = useDefaultLayout({
        id: 'studio-code',
        storage: panelStorage,
        panelIds: [
            ...(!collapsed ? ['code-explorer'] : []),
            'code-source',
            ...(showPreview ? ['code-preview'] : [])
        ],
        onlySaveAfterUserInteractions: true
    });
    const blocked = busy || (!!path && sync !== 'Saved draft');
    const editing = useRef(false);
    function open(file: string) {
        editing.current = false;
        setDraftKey(crypto.randomUUID());
        setChange(undefined);
        setUnsaved(false);
        setSync('Opening');
        setPath(file);
        setGeneration((g) => g + 1);
        setArtifact('');
    }
    const updateStatus = useCallback((sync: Sync) => {
        if (sync === 'Saving') editing.current = true;
        if (sync === 'Saved draft') editing.current = false;
        setSync(sync);
        if (sync === 'Saving') setUnsaved(true);
        else if (sync === 'Saved draft') setUnsaved(false);
    }, []);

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
    const openSource = (file: string) => {
        setCollapsed(window.matchMedia('(max-width: 767px)').matches);
        open(file);
    };
    const create = async (file: { path: string; text: string }) => {
        setBusy(true);
        try {
            const next = await workspace<Tree>(id, 'files/' + file.path, 'PUT', {
                version: tree.version,
                text: file.text
            });
            setTree(next);
            openSource(file.path);
        } catch (e) {
            await load().catch(() => {});
            throw e;
        } finally {
            setBusy(false);
        }
    };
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
    const previewStatus = (
        <output
            className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground"
            aria-live="polite"
        >
            {draft.updating ? (
                'Updating preview…'
            ) : draft.error ? (
                <button
                    type="button"
                    aria-expanded={showError}
                    title="Toggle compiler error"
                    className="cursor-pointer truncate text-destructive underline underline-offset-2"
                    onClick={() => hideError(showError ? tree?.version : undefined)}
                >
                    {draft.hash ? 'Showing last working preview' : 'Preview failed'}
                </button>
            ) : draft.hash ? (
                <>
                    <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full bg-emerald-500"
                    />
                    Preview ready
                </>
            ) : (
                'Preview'
            )}
        </output>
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
            {recoveryProblem && (
                <p role="alert" className="px-3 text-xs">
                    {recoveryProblem}
                </p>
            )}
            {vault &&
                !resolving &&
                copies
                    .filter((row) => row.scope === scope)
                    .map((copy) => (
                        <div
                            key={copy.key}
                            className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs"
                        >
                            <span className="flex-1 break-all">
                                Unsent copy of <strong>{copy.path}</strong> on this device ·{' '}
                                {new Date(copy.updated).toLocaleString()}
                            </span>
                            <Button
                                size="xs"
                                variant="outline"
                                disabled={blocked}
                                onClick={() =>
                                    void action(async () => {
                                        const target = copy.target ?? copy.path;
                                        const incoming = await snapshot(id, target);
                                        if (editing.current)
                                            throw Error(
                                                'Wait for pending edits to save before recovering a copy.'
                                            );
                                        const key = crypto.randomUUID();
                                        await claimCopy(vault, copy, key);
                                        if (editing.current) {
                                            setCopies((old) =>
                                                old.map((c) =>
                                                    c.key === copy.key ? { ...c, key } : c
                                                )
                                            );
                                            throw Error(
                                                'Wait for pending edits to save before recovering a copy.'
                                            );
                                        }
                                        setPath(target);
                                        setDraftKey(key);
                                        setSync('Conflict');
                                        setUnsaved(true);
                                        setChange({
                                            path: target,
                                            local: copy.local,
                                            before: copy.before,
                                            incoming,
                                            recovered: true,
                                            result: copy.result
                                        });
                                        setCopies((old) =>
                                            old.filter((row) => row.key !== copy.key)
                                        );
                                    })
                                }
                            >
                                Review local copy
                            </Button>
                            <Button
                                size="xs"
                                variant="ghost"
                                disabled={blocked}
                                onClick={() => {
                                    if (confirm('Delete this unsent copy from this browser?'))
                                        void claimCopy(vault, copy)
                                            .then(() =>
                                                setCopies((old) =>
                                                    old.filter((row) => row.key !== copy.key)
                                                )
                                            )
                                            .catch(storageFailure);
                                }}
                            >
                                Delete copy
                            </Button>
                        </div>
                    ))}
            {change && (
                <WorkspaceChanges
                    key={change.path + ':' + change.incoming.version}
                    id={id}
                    change={change}
                    tree={tree}
                    persist={(target, result) => {
                        if (vault && scope && change.local !== undefined)
                            void keepDraft(vault, {
                                key: draftKey,
                                scope,
                                path: change.path,
                                before: change.before,
                                local: change.local,
                                target,
                                result
                            }).catch(storageFailure);
                    }}
                    dismiss={() => setChange(undefined)}
                    finish={(next, target) => {
                        editing.current = false;
                        if (scope && vault) void clearDraft(draftKey).catch(storageFailure);
                        open('unavailable' in next && next.unavailable ? '' : target);
                        void load('files' in next ? next : undefined).catch(() => {});
                    }}
                />
            )}
            {!starter && link && (
                <StudioLive
                    onSelect={setSession}
                    link={link}
                    entry={preview ? preview.kind + '/' + preview.name : undefined}
                />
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
                        {startingFile ? (
                            <NewSource
                                tree={tree}
                                blocked={blocked}
                                create={create}
                                cancel={() => startFile(false)}
                            />
                        ) : (
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={blocked}
                                onClick={() => startFile(true)}
                            >
                                <FilePlusIcon />
                                New file
                            </Button>
                        )}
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
                            <Button
                                size="sm"
                                variant="ghost"
                                title="Clone this project to your computer with Git"
                                onClick={() => setPanel('clone')}
                            >
                                <TerminalWindowIcon />
                                Develop locally
                            </Button>
                            {hasBackend && (
                                <PreviewRuntime
                                    key={id}
                                    runtime={runtime}
                                    services={tree.entries
                                        .filter((e) => e.kind === 'service')
                                        .map((e) => e.name)}
                                    disabled={
                                        blocked || !draft.hash || !!draft.error || draft.updating
                                    }
                                />
                            )}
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
                        <ResizablePanelGroup
                            orientation="horizontal"
                            defaultLayout={defaultLayout}
                            onLayoutChanged={onLayoutChanged}
                            className="min-h-0 flex-1 max-md:flex-col! max-md:overflow-y-auto! max-md:[&>[data-panel]]:flex-none!"
                        >
                            {!collapsed && (
                                <>
                                    <ResizablePanel
                                        id="code-explorer"
                                        defaultSize={256}
                                        minSize={188}
                                        maxSize="45%"
                                        groupResizeBehavior="preserve-pixel-size"
                                        style={{ overflow: 'hidden' }}
                                    >
                                        <aside
                                            className="flex h-72 flex-col border-b bg-muted/20 md:h-full md:border-b-0"
                                            aria-label="File explorer"
                                        >
                                            <SourceExplorer
                                                tree={tree}
                                                path={path}
                                                open={openSource}
                                                people={people}
                                                blocked={blocked}
                                                create={create}
                                            />
                                            <div className="flex flex-wrap items-start gap-1 border-t p-2 md:flex-col">
                                                {assetsButton}
                                                {tasks}
                                            </div>
                                        </aside>
                                    </ResizablePanel>
                                    <ResizableHandle
                                        withHandle
                                        aria-label="Resize file explorer"
                                        className="max-md:hidden"
                                    />
                                </>
                            )}
                            <ResizablePanel
                                id="code-source"
                                minSize={280}
                                style={{ overflow: 'hidden' }}
                            >
                                <div className="relative flex h-72 min-w-0 flex-col overflow-hidden md:h-full">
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
                                                {!showPreview && draft.error && previewStatus}
                                                {preview && !auto && (
                                                    <Button
                                                        size="xs"
                                                        variant="ghost"
                                                        onClick={() => setAuto(true)}
                                                    >
                                                        <SidebarSimpleIcon className="rotate-180" />
                                                        Show preview
                                                    </Button>
                                                )}
                                                <Button
                                                    size="icon-sm"
                                                    variant="ghost"
                                                    aria-label="Delete file"
                                                    title="Delete file"
                                                    disabled={blocked}
                                                    onClick={() => {
                                                        if (
                                                            !confirm(
                                                                'Delete ' +
                                                                    path +
                                                                    ' from the shared draft? Existing commits and releases keep the file.'
                                                            )
                                                        )
                                                            return;
                                                        void action(async () => {
                                                            setTree(
                                                                await workspace<Tree>(
                                                                    id,
                                                                    'files/' + path,
                                                                    'DELETE',
                                                                    { version: tree.version }
                                                                )
                                                            );
                                                            open('');
                                                        });
                                                    }}
                                                >
                                                    <TrashIcon />
                                                </Button>
                                            </div>
                                            {sync === 'Editor unavailable' && (
                                                <div role="alert" className="p-4">
                                                    The editor failed to download. Check your
                                                    connection, then reload this page.{' '}
                                                    <Button
                                                        onClick={() => window.location.reload()}
                                                    >
                                                        Reload editor
                                                    </Button>
                                                </div>
                                            )}
                                            {resolving && (
                                                <p className="m-auto max-w-md p-5 text-center">
                                                    Review your unsent edits above to resume
                                                    editing. The preview shows the shared draft.
                                                </p>
                                            )}
                                            {link && !resolving && (
                                                <Editor
                                                    link={link}
                                                    key={id + generation + path}
                                                    id={id}
                                                    path={path}
                                                    status={updateStatus}
                                                    vault={vault}
                                                    draftKey={draftKey}
                                                    changed={(incoming) => {
                                                        const {
                                                            local,
                                                            before,
                                                            incoming: latest
                                                        } = incoming;
                                                        if (local !== undefined) {
                                                            setSync('Conflict');
                                                            setUnsaved(true);
                                                            setChange(incoming);
                                                        } else {
                                                            open(
                                                                latest.unavailable
                                                                    ? ''
                                                                    : incoming.path
                                                            );
                                                            if (scope && vault)
                                                                void clearDraft(draftKey).catch(
                                                                    storageFailure
                                                                );
                                                            if (before !== latest.text)
                                                                setChange(incoming);
                                                        }
                                                        void load().catch(() => {});
                                                    }}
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
                                                {tree.files.length
                                                    ? 'Open a file'
                                                    : 'Create a file'}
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
                            </ResizablePanel>
                            {showPreview && (
                                <>
                                    <ResizableHandle
                                        withHandle
                                        aria-label="Resize preview"
                                        className="max-md:hidden"
                                    />
                                    <ResizablePanel
                                        id="code-preview"
                                        defaultSize="33.333%"
                                        minSize={212}
                                        style={{ overflow: 'hidden' }}
                                    >
                                        <div className="h-52 overflow-hidden md:h-full">
                                            <StudioPreview
                                                toolbar={{
                                                    status: previewStatus,
                                                    hide: () => setAuto(false)
                                                }}
                                                session={session}
                                                key={path}
                                                project={id}
                                                continuous={runtime.data?.generation}
                                                preview={
                                                    draft.hash &&
                                                    runtime.data?.rejected === draft.hash &&
                                                    runtime.data.active
                                                        ? runtime.data.active
                                                        : draft.hash
                                                }
                                                entry={preview.kind + '/' + preview.name}
                                            />
                                        </div>
                                    </ResizablePanel>
                                </>
                            )}
                        </ResizablePanelGroup>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                            <span title={tree.commit}>
                                Last commit{' '}
                                <code className="text-foreground" data-git-variable>
                                    {tree.commit.slice(0, 8) || 'None'}
                                </code>
                            </span>
                            <span>
                                {resolving
                                    ? 'Unsent edits in this tab'
                                    : tree.dirty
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
                            <WorkspaceActivity id={id} version={tree.version} />
                            {tree.lastPush && (
                                <p className="break-all">
                                    Last Git push by {tree.lastPush.by} ·{' '}
                                    <code>{tree.lastPush.commit.slice(0, 8)}</code>
                                </p>
                            )}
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
