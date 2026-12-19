import {
    CaretDownIcon,
    CheckIcon,
    DotsThreeIcon,
    EyeIcon,
    FolderIcon,
    GearIcon,
    GitBranchIcon,
    PencilSimpleIcon,
    PresentationIcon,
    PlusIcon,
    TerminalIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { PickOrCreate } from '@repo/ui/components/pick-or-create';
import { Popover, PopoverContent, PopoverTrigger } from '@repo/ui/components/popover';
import { SegmentedControl, SegmentedControlItem } from '@repo/ui/components/segmented-control';
import { SideRail, SideRailItem } from '@repo/ui/components/side-rail';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { tabState } from '@repo/ui/lib/browser-storage';
import { cn } from '@repo/ui/lib/utils';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
    createContext,
    use,
    useEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { isAdmin } from '~/lib/authz';
import { canEditIn, formatLabel } from '~/lib/projectRole';
import { editLink, type EditPlace, type StudioMode } from '~/lib/studioLinks';
import { workspace, type SourceBranch, type Tree } from '~/lib/workspaceClient';
import { projectQueryOptions } from '~/server/projects.queries';

import { PublishDialog } from './PublishDialog';

/**
 * The Studio shell (prototype `VK.studioBar` and `VK.studioRail`): the context bar with the
 * project, its format and branch switchers, the editing-mode switch, *Show on wall* (filled by the
 * page), *Save version* (filled by the page) and *Publish…*; and the project menu beside the page.
 *
 * Project pages pass `current`; the editor and Source pass `mode` too, which shows the
 * Slides / Split / Source switch (⌘E toggles code and slides) and collapses the menu to icons
 * (decisions 58, 67, 71). Pages put their own bar controls in with `<StudioBarActions>`.
 */
export type StudioPage = 'overview' | 'edit' | 'media' | 'versions' | 'run' | 'settings';

const formatKey = (projectId: string) => 'studio-format:' + projectId;
const slideKey = (projectId: string, stageId: string) =>
    'studio-slide:' + projectId + ':' + stageId;
const editKey = (projectId: string) => 'studio-edit:' + projectId;
const listeners = new Set<() => void>();
function notify() {
    for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The format (stage) being worked on in this tab; the default format until one is chosen. */
export function useStudioFormat(project: {
    id: string;
    defaultStageId: string;
    stages: { id: string; archivedAt?: number | null }[];
}) {
    const stored = useSyncExternalStore(
        subscribe,
        () => tabState.getItem(formatKey(project.id)),
        () => null
    );
    const live = project.stages.filter((s) => !s.archivedAt);
    const format = live.some((s) => s.id === stored) ? stored! : project.defaultStageId;
    return format;
}
export function chooseFormat(projectId: string, stageId: string) {
    tabState.setItem(formatKey(projectId), stageId);
    notify();
}

/** The slide last edited in a format in this tab, which the editor opens on. */
export function lastSlide(projectId: string, stageId: string) {
    return typeof window === 'undefined' ? null : tabState.getItem(slideKey(projectId, stageId));
}
/** Records the format and slide on screen in the editor, for links back from other pages. */
export function rememberSlide(projectId: string, stageId: string, slideId: string) {
    if (tabState.getItem(slideKey(projectId, stageId)) !== slideId)
        tabState.setItem(slideKey(projectId, stageId), slideId);
    if (tabState.getItem(formatKey(projectId)) !== stageId) chooseFormat(projectId, stageId);
}

/** Where the project menu's Edit returns: the last editing mode used in this tab (decision 67). */
export function lastEditMode(projectId: string): StudioMode {
    const mode = typeof window === 'undefined' ? null : tabState.getItem(editKey(projectId));
    return mode === 'split' || mode === 'source' ? mode : 'slides';
}

/**
 * A project page's frame beside the project menu (prototype `.page`): it fills the width from the
 * gutter and is never centred, so every page starts in the same place at any window width.
 */
export const STUDIO_PAGE = 'w-full px-gutter py-8 max-lg:px-6 max-md:px-4';

/** *Save version* as the overflow menu offers it. */
type MenuSave = { disabled: boolean; onSave: () => void };
type Bar = { slot: HTMLElement | null; save: (item: MenuSave | null) => void };
const BarSlot = createContext<Bar | null>(null);

/**
 * Puts page controls into the Studio bar, in this order: the quiet note (`StudioBarNote`), *Show
 * on wall* and *Save version* (`StudioBarSave`). *Publish…* follows from the shell.
 */
export function StudioBarActions({ children }: { children: ReactNode }) {
    const bar = use(BarSlot);
    return bar?.slot ? createPortal(children, bar.slot) : null;
}

/**
 * The bar's quiet note ("Shared draft saved · not a version yet"). It takes the room left and truncates
 * first, with a tooltip; its size never counts towards the bar's, so it pushes nothing.
 */
export function StudioBarNote({ children, title }: { children: ReactNode; title?: string }) {
    return (
        <output
            aria-live="polite"
            title={title ?? (typeof children === 'string' ? children : undefined)}
            className="min-w-0 flex-1 truncate text-right text-text-2 contain-inline-size max-lg:hidden"
        >
            {children}
        </output>
    );
}

/**
 * *Save version* in the bar. Below 1024 px it moves into the bar's overflow menu with *Publish…*,
 * so the bar keeps one line.
 */
export function StudioBarSave({
    primary,
    disabled,
    title,
    onSave
}: {
    primary: boolean;
    disabled: boolean;
    title: string;
    onSave: () => void;
}) {
    const bar = use(BarSlot);
    const latest = useRef(onSave);
    useEffect(() => {
        latest.current = onSave;
    });
    const save = bar?.save;
    useEffect(() => {
        if (!save) return;
        save({ disabled, onSave: () => latest.current() });
        return () => save(null);
    }, [save, disabled]);
    return (
        <Button
            variant={primary ? 'default' : 'outline'}
            className="shrink-0 max-lg:hidden"
            disabled={disabled}
            aria-keyshortcuts="Meta+S"
            title={title}
            onClick={onSave}
        >
            Save version
        </Button>
    );
}

export function StudioShell({
    projectId,
    current,
    mode,
    format,
    onFormat,
    branch = '',
    onBranch,
    editing,
    children
}: {
    projectId: string;
    current: StudioPage | null;
    /** The editing mode, in the editor and Source only. */
    mode?: StudioMode;
    /** The format (stage) shown; defaults to the tab's chosen format. */
    format?: string;
    /** Switch format. Defaults to remembering the choice for this tab. */
    onFormat?: (stageId: string) => void;
    /** The workspace branch key; '' is main. */
    branch?: string;
    /** Switch branch. Defaults to adding `?branch=` to project pages. */
    onBranch?: (key: string) => void;
    /**
     * In the slide editor: the working copy and slide on screen, which Slides and Split keep, and
     * the selected live element's entry, whose file Split and Source open.
     */
    editing?: { commit: string; slide: string; entry?: string | null };
    children: ReactNode;
}) {
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const chosen = useStudioFormat(project);
    const stageId = format ?? chosen;
    const navigate = useNavigate();
    const [slot, setSlot] = useState<HTMLElement | null>(null);
    const [save, setSave] = useState<MenuSave | null>(null);
    const bar = useMemo<Bar>(() => ({ slot, save: setSave }), [slot]);
    const [publishing, setPublishing] = useState(false);
    const admin = isAdmin(user?.role);
    const editor = canEditIn(project, user);
    const search = { branch: branch || undefined };
    const place: EditPlace = {
        branch,
        format: stageId,
        ...(editing && { commit: editing.commit, slide: editing.slide })
    };
    const code = editing?.entry ? { entry: editing.entry } : null;

    useEffect(() => {
        if (mode) tabState.setItem(editKey(projectId), mode);
    }, [mode, projectId]);

    useEffect(() => {
        if (!mode) return;
        const onKey = (event: KeyboardEvent) => {
            if (!editor) return;
            if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'e') return;
            event.preventDefault();
            const next = mode === 'source' ? 'slides' : mode === 'split' ? 'slides' : 'source';
            void navigate(editLink(projectId, next, place, code));
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    });

    const rail = (
        <SideRail label="Project" compact={!!mode}>
            <SideRailItem
                icon={EyeIcon}
                label="Overview"
                aria-current={current === 'overview' ? 'page' : undefined}
                render={
                    <Link
                        to="/quarry/projects/$projectId"
                        params={{ projectId }}
                        search={search}
                        activeOptions={{ exact: true }}
                    />
                }
            />
            {editor ? (
                <SideRailItem
                    icon={PencilSimpleIcon}
                    label="Edit"
                    aria-current={current === 'edit' ? 'page' : undefined}
                    render={
                        <Link {...editLink(projectId, mode ?? lastEditMode(projectId), place)} />
                    }
                />
            ) : (
                // A project viewer looks at the slides in the editor, read-only (decision 100).
                <SideRailItem
                    icon={PresentationIcon}
                    label="Slides"
                    aria-current={current === 'edit' ? 'page' : undefined}
                    render={<Link {...editLink(projectId, 'slides', place)} />}
                />
            )}
            <SideRailItem
                icon={FolderIcon}
                label="Media"
                aria-current={current === 'media' ? 'page' : undefined}
                render={
                    <Link
                        to="/quarry/projects/$projectId/media"
                        params={{ projectId }}
                        search={search}
                    />
                }
            />
            <SideRailItem
                icon={GitBranchIcon}
                label="Versions"
                aria-current={current === 'versions' ? 'page' : undefined}
                render={
                    <Link
                        to="/quarry/projects/$projectId/versions"
                        params={{ projectId }}
                        search={search}
                    />
                }
            />
            {admin && (
                <SideRailItem
                    icon={TerminalIcon}
                    label="Run"
                    aria-current={current === 'run' ? 'page' : undefined}
                    render={
                        <Link
                            to="/quarry/projects/$projectId/run"
                            params={{ projectId }}
                            search={search}
                        />
                    }
                />
            )}
            {editor && (
                <SideRailItem
                    icon={GearIcon}
                    label="Settings"
                    aria-current={current === 'settings' ? 'page' : undefined}
                    render={
                        <Link
                            to="/quarry/projects/$projectId/settings"
                            params={{ projectId }}
                            search={search}
                        />
                    }
                />
            )}
        </SideRail>
    );

    return (
        <BarSlot value={bar}>
            <div className="flex h-full min-h-0 flex-col">
                <section
                    aria-label="Presentation"
                    className="flex min-h-bar-context shrink-0 items-center gap-4 border-b border-line bg-panel px-6 py-2 max-lg:gap-3 max-lg:px-4"
                >
                    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2">
                        <Link to="/quarry" className="text-text-2 hover:text-text max-xl:hidden">
                            Projects
                        </Link>
                        <span aria-hidden className="text-text-3 max-xl:hidden">
                            /
                        </span>
                        <Link
                            to="/quarry/projects/$projectId"
                            params={{ projectId }}
                            className="max-w-64 truncate font-semibold hover:underline max-xl:max-w-40"
                        >
                            {project.name}
                        </Link>
                        <FormatSwitch
                            projectId={projectId}
                            branch={branch}
                            current={stageId}
                            canAdd={editor}
                            onChoose={(id) =>
                                onFormat ? onFormat(id) : chooseFormat(projectId, id)
                            }
                        />
                        <BranchSwitch
                            projectId={projectId}
                            current={branch}
                            onChoose={(key) =>
                                onBranch
                                    ? onBranch(key)
                                    : void navigate({
                                          to: '.',
                                          search: (old: Record<string, unknown>) => ({
                                              ...old,
                                              branch: key || undefined
                                          })
                                      })
                            }
                        />
                    </nav>
                    {mode && editor && (
                        <SegmentedControl
                            aria-label="Editing mode"
                            aria-keyshortcuts="Meta+E"
                            title="Slides, Split or Source · ⌘E"
                            value={[mode]}
                        >
                            {(['slides', 'split', 'source'] as const).map((m) => (
                                <SegmentedControlItem
                                    key={m}
                                    value={m}
                                    nativeButton={false}
                                    render={<Link {...editLink(projectId, m, place, code)} />}
                                >
                                    {m === 'slides' ? 'Slides' : m === 'split' ? 'Split' : 'Source'}
                                </SegmentedControlItem>
                            ))}
                        </SegmentedControl>
                    )}
                    {/* The note takes what is left and truncates; nothing here wraps or shrinks. */}
                    <div className="ml-auto flex flex-1 items-center justify-end gap-2">
                        <div ref={setSlot} className="flex flex-1 items-center justify-end gap-2" />
                        {editor && (
                            <Button
                                variant="outline"
                                className={cn('shrink-0', mode && 'max-lg:hidden')}
                                onClick={() => setPublishing(true)}
                            >
                                Publish…
                            </Button>
                        )}
                        {mode && (save || editor) && (
                            <DropdownMenu>
                                <DropdownMenuTrigger
                                    render={
                                        <Button
                                            variant="outline"
                                            size="icon"
                                            className="shrink-0 lg:hidden"
                                            aria-label="More actions"
                                            title="More actions"
                                        />
                                    }
                                >
                                    <DotsThreeIcon />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    {save && (
                                        <DropdownMenuItem
                                            disabled={save.disabled}
                                            onClick={save.onSave}
                                        >
                                            Save version
                                        </DropdownMenuItem>
                                    )}
                                    {editor && (
                                        <DropdownMenuItem onClick={() => setPublishing(true)}>
                                            Publish…
                                        </DropdownMenuItem>
                                    )}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        )}
                    </div>
                </section>
                <div className="flex min-h-0 flex-1 max-md:flex-col">
                    {rail}
                    <div className="relative min-h-0 min-w-0 flex-1">{children}</div>
                </div>
            </div>
            {publishing && (
                <PublishDialog
                    projectId={projectId}
                    stageId={stageId}
                    onClose={() => setPublishing(false)}
                />
            )}
        </BarSlot>
    );
}

function FormatSwitch({
    projectId,
    branch,
    current,
    canAdd,
    onChoose
}: {
    projectId: string;
    branch: string;
    current: string;
    canAdd: boolean;
    onChoose: (stageId: string) => void;
}) {
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const stages = project.stages.filter((s) => !s.archivedAt);
    const stage = stages.find((s) => s.id === current) ?? stages[0];
    if (!stage) return null;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <Button
                        variant="outline"
                        size="sm"
                        className="font-mono"
                        aria-label={`Format: ${stage.name}, ${formatLabel(stage.layout)}. Switch format`}
                    />
                }
            >
                {/* Room for "16 × 16", so changing format never moves the mode switch. */}
                <span className="min-w-[7ch] text-left">{formatLabel(stage.layout)}</span>
                <CaretDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-80">
                <DropdownMenuGroup>
                    <DropdownMenuLabel>Formats</DropdownMenuLabel>
                    {stages.map((s) => (
                        <DropdownMenuItem key={s.id} onClick={() => onChoose(s.id)}>
                            <WallGlyph wall={s.layout} boxed />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate">{s.name}</span>
                                <span className="block text-text-2">
                                    <span className="font-mono">{formatLabel(s.layout)}</span>
                                    {' · '}
                                    {s.publishedCommitId ? 'In the Gallery' : 'No release yet'}
                                </span>
                            </span>
                            {s.id === stage.id ? <CheckIcon /> : null}
                        </DropdownMenuItem>
                    ))}
                </DropdownMenuGroup>
                {canAdd && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            render={
                                <Link
                                    to="/quarry/projects/$projectId/settings"
                                    params={{ projectId }}
                                    search={{ branch: branch || undefined }}
                                    hash="formats"
                                />
                            }
                        >
                            <PlusIcon /> Add format…
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

/** The project's workspace branches; main only when they cannot be read (viewers). */
export function useBranches(projectId: string) {
    return useQuery({
        queryKey: ['workspace-branches', projectId],
        queryFn: () => workspace<SourceBranch[]>(projectId, 'branches'),
        retry: false
    });
}

/**
 * Make a paired branch from main's latest code version, in Vizzy and in Git. Main's code edits
 * must be saved as a version first; the server's refusal arrives as a toast.
 */
export function useCreateBranch(projectId: string, onCreated: (key: string) => void) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (name: string) => {
            const main = await workspace<Tree>(projectId, 'tree');
            if (main.dirty) throw new Error('Save main’s code as a version first.');
            return workspace<SourceBranch>(projectId, 'branches', 'POST', {
                version: main.version,
                name
            });
        },
        onSuccess: (branch) => {
            toast.success('Branch ' + branch.name + ' created in Vizzy and in Git, from main');
            void queryClient.invalidateQueries({ queryKey: ['workspace-branches', projectId] });
            onCreated(branch.key);
        },
        onError: (e) => toast.error(e.message)
    });
}

/** The branch chooser: find a branch, or type a new name to make it from main and switch to it. */
function BranchSwitch({
    projectId,
    current,
    onChoose
}: {
    projectId: string;
    current: string;
    onChoose: (key: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const find = useRef<HTMLInputElement>(null);
    const { data } = useBranches(projectId);
    const live = (data ?? []).filter((b) => !b.archived);
    const name = data?.find((b) => b.key === current)?.name ?? (current ? '…' : 'main');
    const choose = (key: string) => {
        setOpen(false);
        onChoose(key);
    };
    const create = useCreateBranch(projectId, choose);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Branch: ${name}. Switch branch`}
                        className="max-w-48"
                    />
                }
            >
                <GitBranchIcon />
                <span className="truncate font-mono">{name}</span>
                <CaretDownIcon />
            </PopoverTrigger>
            <PopoverContent align="start" className="w-72 gap-2 p-2" initialFocus={find}>
                <PickOrCreate
                    label="Find or name a branch"
                    inputRef={find}
                    options={(live.length ? live : [{ key: '', name: 'main', dirty: false }]).map(
                        (b) => ({
                            value: b.key,
                            label: b.name,
                            icon: <GitBranchIcon className="size-4 shrink-0" aria-hidden />,
                            hint: b.dirty ? 'draft' : undefined
                        })
                    )}
                    isSelected={(key) => key === current}
                    onPick={choose}
                    // Viewers cannot read branches, so they cannot make one either.
                    onCreate={data ? (branch) => create.mutate(branch) : undefined}
                    disabled={create.isPending}
                    listClassName="font-mono"
                />
                <Link
                    to="/quarry/projects/$projectId/versions"
                    params={{ projectId }}
                    search={{ branch: current || undefined }}
                    hash="branches"
                    onClick={() => setOpen(false)}
                    className="flex h-control items-center rounded-ctl border-t border-line px-3 text-text-2 outline-accent hover:bg-hover hover:text-text focus-visible:outline-2"
                >
                    Manage branches…
                </Link>
            </PopoverContent>
        </Popover>
    );
}
