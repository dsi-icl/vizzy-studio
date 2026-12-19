import {
    CodeIcon,
    SidebarSimpleIcon,
    FilePlusIcon,
    ImagesIcon,
    MonitorPlayIcon,
    PlayIcon,
    TerminalWindowIcon,
    TrashIcon,
    XIcon,
    CalendarBlankIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button, buttonVariants } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { EmptyState, ErrorNotice } from '@repo/ui/components/feedback';
import { Input } from '@repo/ui/components/input';
import {
    ResizablePanel,
    ResizablePanelGroup,
    ResizableHandle
} from '@repo/ui/components/resizable';
import { useSuspenseQuery } from '@tanstack/react-query';
import { Link, useBlocker, useRouter, useSearch } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';

import { PreviewRuntime, usePreviewRuntime } from '~/components/PreviewRuntime';
import { SourceExplorer, NewSource } from '~/components/SourceExplorer';
import {
    LiveSessionPicker,
    People,
    StudioLive,
    useDraft,
    useLiveSessions,
    useStudioLink
} from '~/components/StudioLive';
import { StudioPreview } from '~/components/StudioPreview';
import { WorkspaceAssets } from '~/components/WorkspaceAssets';
import { WorkspaceChanges, snapshot, type Change } from '~/components/WorkspaceChanges';
import { WorkspaceDebug } from '~/components/WorkspaceDebug';
import { isAdmin } from '~/lib/authz';
import { focusInCodePane } from '~/lib/codePane';
import { DraftVault } from '~/lib/draftVault';
import {
    keepDraft,
    claimCopy,
    clearDraft,
    localCopies,
    markOpen,
    type StoredDraft
} from '~/lib/localDrafts';
import {
    clearDirty,
    closeTab,
    keepTabs,
    markDirty,
    openFilesOf,
    openTab,
    rememberView,
    useOpenFiles,
    type FileView
} from '~/lib/openFiles';
import { watchRecoveryLock } from '~/lib/recoverySession';
import { sourceFileOf, sourceRequestKey, sourceRequestOf } from '~/lib/sourceRequest';
import type { Session } from '~/lib/studioLink';
import type { StudioLink } from '~/lib/studioLink';
import { workspace, type Tree } from '~/lib/workspaceClient';

import { OpenFileTabs } from './OpenFileTabs';
import { StudioBarActions, StudioBarNote, StudioBarSave, useBranches } from './StudioShell';
import { StudioFiles, useFilesPanel } from './StudioWorkspace';

/**
 * The Source workspace (S08, S09): the shared code editor with remote carets, the file explorer
 * in the Studio left panel, the draft preview (one toggle, decision 71), local recovery, conflict
 * review, live editing on a wall and *Save version* for code. Used by Source and, without the
 * preview, under the slide in Split.
 */
const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

type Sync = 'Opening' | 'Saved draft' | 'Saving' | 'Offline' | 'Editor unavailable' | 'Conflict';
function Editor({
    link,
    id,
    path,
    status,
    vault,
    draftKey,
    view: initialView,
    remember,
    changed,
    refresh
}: {
    id: string;
    path: string;
    link: StudioLink;
    status: (s: Sync) => void;
    vault?: DraftVault;
    draftKey: string;
    /** Where this file was left: restored when it opens. */
    view?: FileView;
    remember: (view: FileView) => void;
    changed: (change: Change) => void;
    refresh: (saved?: Tree) => void;
}) {
    const scope = vault?.scope;
    const host = useRef<HTMLDivElement>(null);
    const onChange = useRef(changed);
    onChange.current = changed;
    const keep = useRef(remember);
    keep.current = remember;
    const start = useRef(initialView);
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
                            EditorView.contentAttributes.of({
                                'aria-label': 'Code editor, ' + path
                            })
                        ]
                    });
                    tools.attach(view);
                    // Back where it was left: selection and scroll (Source, Split and reloads).
                    const left = start.current;
                    if (left) {
                        const end = view.state.doc.length;
                        view.dispatch({
                            selection: {
                                anchor: Math.min(left.anchor, end),
                                head: Math.min(left.head, end)
                            }
                        });
                        requestAnimationFrame(() => {
                            view.scrollDOM.scrollTop = left.scrollTop;
                        });
                    }
                    let pending: ReturnType<typeof setTimeout> | undefined;
                    const note = () => {
                        const { anchor, head } = view.state.selection.main;
                        keep.current({ anchor, head, scrollTop: view.scrollDOM.scrollTop });
                    };
                    const later = () => {
                        clearTimeout(pending);
                        pending = setTimeout(note, 250);
                    };
                    view.scrollDOM.addEventListener('scroll', later, { passive: true });
                    view.dom.addEventListener('keyup', later);
                    view.dom.addEventListener('pointerup', later);
                    close = () => {
                        clearTimeout(pending);
                        note();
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
                    if (disposed) {
                        // Closed while saving: edits that reached the server leave no local copy.
                        if (scope && vault && local === batch)
                            void clearDraft(draftKey).catch(storageFailure);
                        return;
                    }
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
    return <div ref={host} className="min-h-48 flex-1 overflow-hidden bg-bg text-text" />;
}

const SYNC_WORDS: Record<Sync, string> = {
    Opening: 'Opening…',
    'Saved draft': 'Shared draft saved',
    Saving: 'Saving…',
    Offline: 'Offline · edits kept in this tab',
    'Editor unavailable': 'Editor unavailable',
    Conflict: 'Unsent edits'
};
type Panel = 'commit' | 'assets' | 'test';
/**
 * A copy whose text the shared draft already holds was sent after all (a tab closed while saving);
 * it is removed instead of offered as unsent (decision 84).
 */
async function unsentOnly(vault: DraftVault, rows: StoredDraft[]) {
    const kept: StoredDraft[] = [];
    for (const row of rows) {
        const shared = await snapshot(vault.id, row.target ?? row.path).catch(() => undefined);
        if (shared && !shared.unavailable && shared.text === (row.result ?? row.local)) {
            try {
                await claimCopy(vault, row);
                continue;
            } catch {
                // Changed or claimed elsewhere meanwhile: still offer it.
            }
        }
        kept.push(row);
    }
    return kept;
}
function storageFailure() {
    toast.warning('Local recovery unavailable. Download unsent edits before leaving.', {
        id: 'draft-storage'
    });
}

export function SourceWorkspace({
    projectId,
    branch,
    embedded = false
}: {
    projectId: string;
    /** The workspace branch key, or null for main. */
    branch: string | null;
    /** Under the slide in Split: no preview, *Save version* beside the file. */
    embedded?: boolean;
}) {
    const [locked, setLocked] = useState(false);
    const lock = useCallback(() => setLocked(true), []);
    useEffect(() => watchRecoveryLock(lock), [lock]);
    if (locked)
        return (
            <EmptyState
                className="m-6"
                title="Code editor locked"
                body="Reopen Studio to check your session before you carry on."
                action={<Button onClick={() => location.reload()}>Reopen Studio</Button>}
            />
        );
    return (
        <CodeWorkspace
            key={projectId + ':' + (branch ?? '')}
            lock={lock}
            projectId={projectId}
            branch={branch}
            embedded={embedded}
        />
    );
}
function CodeWorkspace({
    lock,
    projectId,
    branch,
    embedded
}: {
    lock: () => void;
    projectId: string;
    branch: string | null;
    embedded: boolean;
}) {
    // What to open comes from the address (`sourceRequestOf`), on a fresh load and while open.
    // This route's own search, so a workspace being left does not take the next page's request.
    const search = useSearch({ strict: false });
    const request = sourceRequestOf(search as Record<string, unknown>);
    const requestKey = sourceRequestKey(request);
    const router = useRouter();
    const id = branch ? projectId + ':' + branch : projectId;
    const [tree, setTree] = useState<Tree>();
    const [path, setPath] = useState('');
    const pathRef = useRef(path);
    pathRef.current = path;
    const files = useOpenFiles(id);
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
                    const { copies: found, locked } = await localCopies(vault);
                    const rows = await unsentOnly(vault, found);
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

    const [busy, setBusy] = useState(false);
    const [artifact, setArtifact] = useState('');
    const [problem, setProblem] = useState('');
    const { data: refs = [], refetch: refreshRefs } = useBranches(projectId);
    const [panel, setPanel] = useState<Panel | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [discarding, setDiscarding] = useState<StoredDraft>();
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const admin = isAdmin(user?.role);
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
            })
            .catch((err) => setProblem(err.message));
    }, [id]);
    useEffect(() => {
        if (tree?.version !== 0) return;
        // A clone in a terminal can create the first commit while the starter is open.
        const refresh = () => {
            void refreshRefs();
            void workspace<Tree>(id, 'tree')
                .then((next) => setTree((old) => (old?.version === 0 ? next : old)))
                .catch((err) => setProblem(err.message));
        };
        window.addEventListener('focus', refresh);
        return () => window.removeEventListener('focus', refresh);
    }, [id, tree?.version, refreshRefs]);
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
    const live = useLiveSessions(
        embedded ? undefined : link,
        preview ? preview.kind + '/' + preview.name : undefined,
        setSession
    );
    const [auto, setAuto] = useState(true);
    const showPreview = !embedded && auto && !!preview;
    const filesPanel = useFilesPanel();
    const sourcePanes = ['code-source', ...(showPreview ? ['code-preview'] : [])];
    const blocked = busy || (!!path && sync !== 'Saved draft');
    const editing = useRef(false);
    function open(file: string) {
        if (file) openTab(id, file);
        else if (pathRef.current) closeTab(id, pathRef.current);
        editing.current = false;
        setDraftKey(crypto.randomUUID());
        setChange(undefined);
        setUnsaved(false);
        setSync('Opening');
        setPath(file);
        setGeneration((g) => g + 1);
        setArtifact('');
    }
    const updateStatus = useCallback(
        (sync: Sync) => {
            if (sync === 'Saving') editing.current = true;
            if (sync === 'Saved draft') editing.current = false;
            setSync(sync);
            if (sync === 'Saving') setUnsaved(true);
            else if (sync === 'Saved draft') setUnsaved(false);
            if (sync === 'Saving' && pathRef.current) markDirty(id, pathRef.current);
        },
        [id]
    );
    // A saved version holds every edit.
    useEffect(() => {
        if (tree && !tree.dirty) clearDirty(id);
    }, [id, tree]);
    // Reopen the files left open here, in Source or Split, unless the address asks for one.
    const restored = useRef(false);
    useEffect(() => {
        if (!tree || restored.current) return;
        restored.current = true;
        const exists = (file: string) => tree.files.some((f) => f.path === file);
        keepTabs(id, exists);
        const { active } = openFilesOf(id);
        if (!request && active && !pathRef.current) open(active);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tree]);
    function closeFile(file: string) {
        if (file !== path) {
            closeTab(id, file);
            return;
        }
        const next = closeTab(id, file);
        editing.current = false;
        setPath('');
        if (next) open(next);
    }

    const mainBranch = !branch;
    // ⌘S opens Save version, as in the slide editor; in Split, only while the code has focus.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return;
            if (embedded && !focusInCodePane()) return;
            event.preventDefault();
            if (tree?.dirty && !blocked) setPanel('commit');
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });
    // Act on the address's request once: open the file (after the open one has saved), or start
    // a new element in the explorer; then drop it from the address so asking again works.
    const [newElement, startElement] = useState(0);
    useEffect(() => {
        if (!request || !tree) return;
        if ('create' in request) {
            // The explorer starts it, or the first-file form before there is a first version.
            startElement((n) => n + 1);
            startFile(true);
        } else {
            if (blocked) return;
            const file =
                'entry' in request
                    ? sourceFileOf(tree.entries, request.entry)
                    : tree.files.some((f) => f.path === request.file)
                      ? request.file
                      : null;
            if (file && file !== path) open(file);
        }
        void router.navigate({
            to: '.',
            search: (prev: Record<string, unknown>) => ({
                ...prev,
                file: undefined,
                entry: undefined,
                create: undefined
            }),
            replace: true
        } as never);
        // `open` is redeclared each render; the request leaves the address once handled.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestKey, tree, blocked, path]);
    const current = tree?.refName ?? 'main';
    if (!tree)
        return problem ? (
            <ErrorNotice className="m-6" title="Source is unavailable" body={problem} />
        ) : (
            <output className="m-6 block text-text-2">Opening source…</output>
        );
    const initialize = () =>
        void action(async () => {
            const initialized = await workspace<Tree>(id, 'initialize', 'POST', {
                version: tree.version
            });
            setTree(initialized);
            setPanel(null);
            open('elements/Welcome.tsx');
            toast.success('Created the first version on main');
        });
    const close = () => {
        setPanel(null);
        setProblem('');
    };
    const error = problem && !panel && (
        <ErrorNotice className="mx-4 mt-3" title="That did not work" body={problem} />
    );
    const create = async (file: { path: string; text: string }) => {
        setBusy(true);
        try {
            const next = await workspace<Tree>(id, 'files/' + file.path, 'PUT', {
                version: tree.version,
                text: file.text
            });
            setTree(next);
            open(file.path);
        } catch (e) {
            await load().catch(() => {});
            throw e;
        } finally {
            setBusy(false);
        }
    };
    const previewStatus = (
        <output
            className="flex min-w-0 items-center gap-1.5 truncate text-text-2"
            aria-live="polite"
        >
            {draft.updating ? (
                'Updating preview…'
            ) : draft.error ? (
                <button
                    type="button"
                    aria-expanded={showError}
                    title="Show or hide the build error"
                    className="cursor-pointer truncate font-semibold text-err underline underline-offset-2"
                    onClick={() => hideError(showError ? tree?.version : undefined)}
                >
                    {draft.hash ? 'Showing the last good build' : 'Preview failed'}
                </button>
            ) : draft.hash ? (
                'Preview ready'
            ) : (
                'Preview'
            )}
        </output>
    );
    const starter =
        refs.length === 1 &&
        !refs[0]?.key &&
        !tree.version &&
        !tree.commit &&
        !tree.files.length &&
        !tree.dirty &&
        !branch;
    const server = tree.entries.find(
        (e) => e.path === path && ['backend', 'service', 'task', 'function'].includes(e.kind)
    );
    const state = resolving
        ? 'Unsent edits in this tab'
        : path && sync !== 'Saved draft'
          ? SYNC_WORDS[sync]
          : tree.dirty
            ? 'Shared draft saved · not a version yet'
            : tree.commit
              ? 'Saved as a version'
              : '';
    const testServer = () =>
        action(async () => {
            if (tree.dirty || !tree.commit) {
                setArtifact(draft.hash!);
                setPanel('test');
                return;
            }
            const build = await workspace<{ hash: string }>(id, 'builds', 'POST', {
                version: tree.version
            });
            setArtifact(build.hash);
            setPanel('test');
        });
    const saveVersion = (
        <Button
            variant={tree.dirty ? 'default' : 'outline'}
            disabled={blocked || !tree.dirty}
            title={
                tree.dirty
                    ? 'Save the shared code as a version · ⌘S'
                    : 'No changes since the last version'
            }
            onClick={() => setPanel('commit')}
        >
            Save version
        </Button>
    );

    return (
        <>
            {!embedded && (
                <StudioBarActions>
                    {state && <StudioBarNote>{state}</StudioBarNote>}
                    {!starter && link && <StudioLive link={link} active={live.active} />}
                    {!starter && (
                        <StudioBarSave
                            primary={tree.dirty}
                            disabled={blocked || !tree.dirty}
                            title={
                                tree.dirty
                                    ? 'Save the shared code as a version · ⌘S'
                                    : 'No changes since the last version'
                            }
                            onSave={() => setPanel('commit')}
                        />
                    )}
                </StudioBarActions>
            )}
            <StudioFiles>
                {starter ? (
                    <EmptyState
                        bare
                        icon={CodeIcon}
                        title="No files yet"
                        body="Start from the Welcome element or add a file."
                    />
                ) : (
                    <>
                        <SourceExplorer
                            key={newElement}
                            start={newElement ? 'element' : undefined}
                            tree={tree}
                            path={path}
                            open={open}
                            people={people}
                            blocked={blocked}
                            create={create}
                        />
                        <div className="flex shrink-0 flex-col items-start gap-1 border-t border-line p-2">
                            <Button variant="ghost" size="sm" onClick={() => setPanel('assets')}>
                                <ImagesIcon />
                                Linked media
                            </Button>
                            {admin && (
                                // A real link: Run is in the project menu, so it opens in the same tab (decision 83).
                                <Link
                                    to="/quarry/projects/$projectId/run"
                                    params={{ projectId }}
                                    search={{ branch: branch ?? undefined }}
                                    hash="settings"
                                    className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                                >
                                    <CalendarBlankIcon />
                                    Task settings
                                </Link>
                            )}
                        </div>
                    </>
                )}
            </StudioFiles>
            <section
                aria-label={'Source of ' + current}
                className="flex h-full min-h-0 min-w-0 flex-col bg-bg"
            >
                {error}
                {recoveryProblem && (
                    <ErrorNotice tone="warn" className="mx-4 mt-3" title={recoveryProblem} />
                )}
                {vault &&
                    !resolving &&
                    copies
                        .filter((row) => row.scope === scope)
                        .map((copy) => (
                            <div
                                key={copy.key}
                                className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2"
                            >
                                <span className="min-w-0 flex-1 break-all">
                                    Unsent copy of <span className="font-mono">{copy.path}</span> on
                                    this device · {new Date(copy.updated).toLocaleString()}
                                </span>
                                <Button
                                    size="sm"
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
                                            openTab(id, target);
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
                                    size="sm"
                                    variant="ghost"
                                    disabled={blocked}
                                    onClick={() => setDiscarding(copy)}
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
                {starter ? (
                    <div className="mx-auto my-auto w-full max-w-3xl px-6 py-8">
                        <h2 className="text-title font-semibold">Add code to your presentation</h2>
                        <p className="mt-2 text-text-2">
                            Start with a Welcome element and a preview. Your slides stay as they are
                            until you add the element and publish.
                        </p>
                        <div className="my-6 grid gap-4 sm:grid-cols-2">
                            <div className="flex flex-col items-start gap-3 rounded-box border border-line bg-panel p-6">
                                <CodeIcon className="size-7 text-text-2" aria-hidden />
                                <h3 className="font-semibold">Work in your browser</h3>
                                <p className="mb-2 flex-1 text-text-2">
                                    Make the first version on main and open the example in the
                                    shared editor.
                                </p>
                                <Button disabled={blocked} onClick={initialize}>
                                    Edit in Studio
                                </Button>
                            </div>
                            <div className="flex flex-col items-start gap-3 rounded-box border border-line bg-panel p-6">
                                <TerminalWindowIcon className="size-7 text-text-2" aria-hidden />
                                <h3 className="font-semibold">Use your own editor</h3>
                                <p className="mb-2 flex-1 text-text-2">
                                    Get the Git address and preview commands. The first clone makes
                                    the same first version.
                                </p>
                                <Button
                                    variant="outline"
                                    nativeButton={false}
                                    render={
                                        <Link
                                            to="/quarry/projects/$projectId/versions"
                                            params={{ projectId }}
                                            hash="git"
                                        />
                                    }
                                >
                                    Develop locally
                                </Button>
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-text-2">Start without the example</span>
                            {startingFile ? (
                                <NewSource
                                    tree={tree}
                                    blocked={blocked}
                                    create={create}
                                    kind={newElement ? 'element' : 'file'}
                                    cancel={() => startFile(false)}
                                />
                            ) : (
                                <Button
                                    variant="outline"
                                    disabled={blocked}
                                    onClick={() => startFile(true)}
                                >
                                    <FilePlusIcon />
                                    New file
                                </Button>
                            )}
                        </div>
                    </div>
                ) : (
                    <ResizablePanelGroup
                        orientation="horizontal"
                        remember="studio-source"
                        panelIds={sourcePanes}
                        className="min-h-0 flex-1 max-md:flex-col! max-md:overflow-y-auto! max-md:[&>[data-panel]]:flex-none!"
                    >
                        <ResizablePanel
                            id="code-source"
                            minSize={280}
                            style={{ overflow: 'hidden' }}
                        >
                            <div className="relative flex h-96 min-w-0 flex-col overflow-hidden md:h-full">
                                {showError && (
                                    <div
                                        role="alert"
                                        className="absolute inset-x-2 bottom-2 z-10 flex max-h-28 items-start gap-2 rounded-ctl border-l-2 border-err bg-raised p-2 shadow-pop"
                                    >
                                        <pre className="max-h-24 min-w-0 flex-1 overflow-auto font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                                            {draft.error}
                                        </pre>
                                        <Button size="sm" variant="outline" onClick={draft.retry}>
                                            Retry preview
                                        </Button>
                                        <Button
                                            size="icon-sm"
                                            variant="ghost"
                                            aria-label="Dismiss the build error"
                                            onClick={() => hideError(tree?.version)}
                                        >
                                            <XIcon />
                                        </Button>
                                    </div>
                                )}
                                {path ? (
                                    <>
                                        <div className="flex min-h-11 flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-1">
                                            <OpenFileTabs
                                                files={files}
                                                blocked={blocked}
                                                show={(file) => file !== path && open(file)}
                                                close={closeFile}
                                            />
                                            <People list={people} />
                                            {!showPreview && draft.error && previewStatus}
                                            {hasBackend && (
                                                <PreviewRuntime
                                                    key={id}
                                                    runtime={runtime}
                                                    services={tree.entries
                                                        .filter((e) => e.kind === 'service')
                                                        .map((e) => e.name)}
                                                    disabled={
                                                        blocked ||
                                                        !draft.hash ||
                                                        !!draft.error ||
                                                        draft.updating
                                                    }
                                                />
                                            )}
                                            {server && (
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={
                                                        blocked ||
                                                        ((!draft.hash ||
                                                            draft.updating ||
                                                            !!draft.error) &&
                                                            (tree.dirty || !tree.commit))
                                                    }
                                                    onClick={() => void testServer()}
                                                >
                                                    <PlayIcon />
                                                    Test {server.name}
                                                </Button>
                                            )}
                                            {filesPanel && (
                                                <Button
                                                    size="sm"
                                                    variant={
                                                        filesPanel.hidden ? 'ghost' : 'secondary'
                                                    }
                                                    aria-pressed={!filesPanel.hidden}
                                                    onClick={filesPanel.toggle}
                                                >
                                                    <SidebarSimpleIcon />
                                                    Files
                                                </Button>
                                            )}
                                            {preview && !embedded && (
                                                <Button
                                                    size="sm"
                                                    variant={showPreview ? 'secondary' : 'ghost'}
                                                    aria-pressed={showPreview}
                                                    onClick={() => setAuto(!showPreview)}
                                                >
                                                    <MonitorPlayIcon />
                                                    Preview
                                                </Button>
                                            )}
                                            {embedded && saveVersion}
                                            <Button
                                                size="icon-sm"
                                                variant="ghost"
                                                aria-label="Delete file"
                                                title="Delete file"
                                                disabled={blocked}
                                                onClick={() => setDeleting(true)}
                                            >
                                                <TrashIcon />
                                            </Button>
                                        </div>
                                        {sync === 'Editor unavailable' && (
                                            <ErrorNotice
                                                className="m-4"
                                                title="The editor did not download"
                                                body="Check your connection, then reload this page."
                                                action={
                                                    <Button
                                                        variant="outline"
                                                        onClick={() => window.location.reload()}
                                                    >
                                                        Reload editor
                                                    </Button>
                                                }
                                            />
                                        )}
                                        {resolving && (
                                            <p className="m-auto max-w-md p-5 text-center text-text-2">
                                                Review your unsent edits above to carry on. The
                                                preview shows the shared draft.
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
                                                view={files.views[path]}
                                                remember={(view) => rememberView(id, path, view)}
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
                                                            latest.unavailable ? '' : incoming.path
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
                                    <EmptyState
                                        bare
                                        className="flex-1"
                                        icon={CodeIcon}
                                        title={tree.files.length ? 'Open a file' : 'Add a file'}
                                        body={
                                            tree.files.length
                                                ? 'Choose a file in the panel to edit the shared draft.'
                                                : 'Add an element, slide or backend from the panel.'
                                        }
                                    />
                                )}
                            </div>
                        </ResizablePanel>
                        {showPreview && (
                            <>
                                <ResizableHandle
                                    aria-label="Resize preview"
                                    className="max-md:hidden"
                                />
                                <ResizablePanel
                                    id="code-preview"
                                    defaultSize="33.333%"
                                    minSize={212}
                                    style={{ overflow: 'hidden' }}
                                >
                                    <div className="h-64 overflow-hidden md:h-full">
                                        <StudioPreview
                                            toolbar={{
                                                status: previewStatus,
                                                session: !embedded && (
                                                    <LiveSessionPicker
                                                        project={id}
                                                        {...live}
                                                        onChoose={live.choose}
                                                    />
                                                ),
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
                                            waiting={
                                                draft.error
                                                    ? 'The preview could not be built: ' +
                                                      draft.error.split('\n')[0]
                                                    : undefined
                                            }
                                        />
                                    </div>
                                </ResizablePanel>
                            </>
                        )}
                    </ResizablePanelGroup>
                )}
            </section>

            <Dialog open={panel !== null} onOpenChange={(next) => !next && close()}>
                <DialogContent size={panel === 'commit' ? 'sm' : 'lg'}>
                    <DialogHeader>
                        <DialogTitle>
                            {panel === 'commit'
                                ? 'Save version'
                                : panel === 'assets'
                                  ? 'Linked media'
                                  : 'Test ' + (server?.name ?? path)}
                        </DialogTitle>
                    </DialogHeader>
                    <DialogBody className="overflow-y-auto">
                        {problem && <ErrorNotice title="That did not work" body={problem} />}
                        {panel === 'commit' && (
                            <form
                                id="save-version"
                                className="flex flex-col gap-3"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    void action(async () => {
                                        setTree(
                                            await workspace<Tree>(id, 'commits', 'POST', {
                                                version: tree.version,
                                                message
                                            })
                                        );
                                        setMessage('');
                                        open(path);
                                        close();
                                        toast.success('Saved as a version on ' + current);
                                    });
                                }}
                            >
                                <p className="text-text-2">
                                    Saves the shared code on{' '}
                                    <span className="font-mono">{current}</span> as a version, with
                                    everyone’s edits. The Gallery keeps its release until someone
                                    publishes.
                                    {mainBranch ? '' : ' Developers pull it as a Git commit.'}
                                </p>
                                <Input
                                    aria-label="What changed"
                                    placeholder="What changed"
                                    autoFocus
                                    value={message}
                                    onChange={(e) => setMessage(e.target.value)}
                                />
                            </form>
                        )}
                        {panel === 'assets' && (
                            <>
                                <p className="text-text-2">
                                    Link library media by path. Media stays outside Git and releases
                                    pin its versions.
                                </p>
                                <WorkspaceAssets
                                    id={id}
                                    tree={tree}
                                    changed={() => setArtifact('')}
                                />
                            </>
                        )}
                        {panel === 'test' && artifact && server && (
                            <>
                                <p className="text-text-2">
                                    {tree.dirty
                                        ? 'Testing the shared draft.'
                                        : 'Testing version ' + tree.commit.slice(0, 8) + '.'}
                                </p>
                                <WorkspaceDebug
                                    checkpoints={checkpoints}
                                    persistent={['backend', 'service'].includes(server.kind)}
                                    key={artifact + path}
                                    id={id}
                                    artifact={artifact}
                                    path={path}
                                />
                            </>
                        )}
                    </DialogBody>
                    {panel === 'commit' && (
                        <DialogFooter>
                            <Button variant="outline" onClick={close}>
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                form="save-version"
                                disabled={blocked || !tree.dirty || !message.trim()}
                            >
                                Save version
                            </Button>
                        </DialogFooter>
                    )}
                </DialogContent>
            </Dialog>
            <ConfirmDialog
                open={deleting}
                onOpenChange={setDeleting}
                title={'Delete ' + path + '?'}
                description="It leaves the shared draft. Earlier versions and releases keep the file."
                confirmLabel="Delete"
                danger
                pending={busy}
                onConfirm={() =>
                    void action(async () => {
                        setTree(
                            await workspace<Tree>(id, 'files/' + path, 'DELETE', {
                                version: tree.version
                            })
                        );
                        setDeleting(false);
                        open('');
                    })
                }
            />
            <ConfirmDialog
                open={!!discarding}
                onOpenChange={(next) => !next && setDiscarding(undefined)}
                title="Delete this unsent copy?"
                description="It is removed from this browser. The shared draft is unchanged."
                confirmLabel="Delete copy"
                danger
                onConfirm={() => {
                    const copy = discarding;
                    setDiscarding(undefined);
                    if (vault && copy)
                        void claimCopy(vault, copy)
                            .then(() =>
                                setCopies((old) => old.filter((row) => row.key !== copy.key))
                            )
                            .catch(storageFailure);
                }}
            />
        </>
    );
}
