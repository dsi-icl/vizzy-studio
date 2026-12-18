import {
    ArchiveIcon,
    ArrowCounterClockwiseIcon,
    DotsThreeIcon,
    EyeIcon,
    GitBranchIcon,
    LockSimpleIcon,
    PencilSimpleIcon,
    PlusIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { DateDisplay } from '@repo/ui/components/date-display';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { EmptyState, ErrorNotice } from '@repo/ui/components/feedback';
import { Field, fieldDescription } from '@repo/ui/components/field';
import { Input } from '@repo/ui/components/input';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { Skeleton } from '@repo/ui/components/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@repo/ui/components/tabs';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { cn } from '@repo/ui/lib/utils';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useLocation, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { PublishDialog, UnpublishDialog, useMayPublish } from '~/components/PublishDialog';
import { editLink, useBranches, useStudioFormat } from '~/components/StudioShell';
import { WorkspaceActivity } from '~/components/WorkspaceActivity';
import { WorkspaceGit } from '~/components/WorkspaceGit';
import { canEditIn, formatLabel } from '~/lib/projectRole';
import { versionName, versionsOf, type Version } from '~/lib/versions';
import { workspace, type SourceBranch, type Tree } from '~/lib/workspaceClient';
import { $createBranchHead } from '~/server/projects.fns';
import { commitsQueryOptions, projectQueryOptions } from '~/server/projects.queries';
import type { deployment } from '~/server/workspace/deployment';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/versions')({
    loader: async ({ context, params }) => {
        const project = await context.queryClient.ensureQueryData(
            projectQueryOptions(params.projectId)
        );
        return { projectName: project?.name ?? 'Project' };
    },
    component: Versions,
    head: ({ loaderData }) => ({
        meta: [{ title: `Versions · ${loaderData?.projectName ?? 'Project'} · Vizzy Studio` }]
    })
});

/**
 * Versions (S12, S13): releases on top, one per format, then branches and the chosen branch's
 * history; Local development in its own tab (decision 61). Publishing points a format's release
 * at a version; it never moves a branch (decisions 2, 15, 23).
 */
function Versions() {
    const { projectId } = Route.useParams();
    const hash = useLocation({ select: (l) => l.hash });
    const navigate = useNavigate();
    const tab = hash === 'git' ? 'git' : 'history';
    return (
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-gutter py-8 max-lg:px-6 max-md:px-4">
            <PageHead
                title="Versions"
                description="Releases are what the Gallery and walls show. Branches exist in Vizzy and in Git."
            />
            <Tabs
                value={tab}
                onValueChange={(value) =>
                    void navigate({
                        to: '.',
                        search: (old: Record<string, unknown>) => old,
                        hash: value === 'git' ? 'git' : undefined,
                        replace: true
                    })
                }
            >
                <TabsList>
                    <TabsTrigger value="history">Branches and history</TabsTrigger>
                    <TabsTrigger value="git">Local development</TabsTrigger>
                </TabsList>
            </Tabs>
            {tab === 'git' ? (
                <LocalDevelopment projectId={projectId} />
            ) : (
                <History projectId={projectId} />
            )}
        </div>
    );
}

function History({ projectId }: { projectId: string }) {
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const { branch } = Route.useSearch();
    const navigate = useNavigate();
    const stageId = useStudioFormat(project);
    const stage = project.stages.find((s) => s.id === stageId)!;
    const editor = canEditIn(project, user);
    const branches = useBranches(projectId);
    const commits = useQuery(commitsQueryOptions(projectId, stageId));
    const versions = commits.data ? versionsOf(commits.data, stage) : [];
    const [creating, setCreating] = useState(false);
    const rows = branches.data ?? [];
    const current = rows.find((b) => b.key === (branch ?? '')) ?? rows[0];
    const choose = (key: string) =>
        void navigate({
            to: '.',
            search: (old: Record<string, unknown>) => ({ ...old, branch: key || undefined })
        });

    return (
        <>
            <Releases projectId={projectId} versions={versions} />
            <section
                aria-labelledby="branches"
                className="grid gap-8 lg:grid-cols-[18rem_minmax(0,1fr)]"
            >
                <div className="min-w-0">
                    <SectionHead
                        id="branches"
                        title="Branches"
                        aside={
                            editor && (
                                <Button variant="ghost" size="sm" onClick={() => setCreating(true)}>
                                    <PlusIcon /> New branch
                                </Button>
                            )
                        }
                    />
                    {branches.isPending ? (
                        <Skeleton className="h-40" />
                    ) : branches.isError ? (
                        <p className="text-text-2">Only editors see the project’s branches.</p>
                    ) : (
                        <ul className="flex flex-col gap-1" aria-label="Branches">
                            {rows.map((b) => (
                                <li key={b.key}>
                                    <button
                                        type="button"
                                        aria-current={b.key === current?.key ? 'true' : undefined}
                                        onClick={() => choose(b.key)}
                                        className={cn(
                                            'flex w-full flex-col gap-0.5 rounded-ctl px-3 py-2 text-left hover:bg-hover aria-[current=true]:bg-press touch-only:min-h-touch',
                                            b.archived && 'text-text-2'
                                        )}
                                    >
                                        <span className="flex items-center gap-2">
                                            <GitBranchIcon
                                                className="size-4 shrink-0"
                                                aria-hidden
                                            />
                                            <span className="min-w-0 flex-1 truncate font-mono">
                                                {b.name}
                                            </span>
                                            {!b.key ? (
                                                <LockSimpleIcon
                                                    className="size-3.5 text-text-2"
                                                    aria-label="Protected: changes arrive by Merge into main"
                                                />
                                            ) : b.archived ? (
                                                <span className="text-text-2">Archived</span>
                                            ) : null}
                                        </span>
                                        <span className="pl-6 text-text-2">
                                            {b.dirty
                                                ? 'Draft · not a version yet'
                                                : b.commit
                                                  ? 'Up to date'
                                                  : 'No code yet'}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className="min-w-0">
                    {current && (
                        <BranchHistory
                            key={current.key}
                            projectId={projectId}
                            branch={current}
                            stageId={stageId}
                            versions={versions.filter(
                                (v) => (v.workspaceBranch ?? '') === current.key
                            )}
                            loading={commits.isPending}
                            editor={editor}
                        />
                    )}
                </div>
            </section>
            {creating && (
                <NewBranch
                    projectId={projectId}
                    onClose={(key) => {
                        setCreating(false);
                        if (key) choose(key);
                    }}
                />
            )}
        </>
    );
}

type Deployment = Awaited<ReturnType<typeof deployment>>;

/** Releases on top (decision 61): each format's release, with Preview, Publish and Unpublish. */
function Releases({ projectId, versions }: { projectId: string; versions: Version[] }) {
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const mayPublish = useMayPublish();
    const { branch } = Route.useSearch();
    const [publishing, setPublishing] = useState<string>();
    const [unpublishing, setUnpublishing] = useState<string>();
    const runtime = useQuery({
        queryKey: ['workspace-runtime', projectId],
        queryFn: () => workspace<Deployment>(projectId, 'runtime'),
        retry: false
    });
    const stages = project.stages.filter((s) => !s.archivedAt).sort((a, b) => a.order - b.order);
    return (
        <section aria-labelledby="releases">
            <SectionHead id="releases" title="Releases" aside="Each format has its own release" />
            <ul className="divide-y divide-line rounded-box border border-line">
                {stages.map((stage) => {
                    const published = stage.publishedCommitId;
                    const version = versions.find((v) => v.id === published);
                    const walls =
                        runtime.data?.walls.filter((w) => w.commit === published).length ?? 0;
                    return (
                        <li
                            key={stage.id}
                            className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3"
                        >
                            <span className="flex w-14 shrink-0 justify-center">
                                <WallGlyph
                                    wall={stage.layout}
                                    size={3}
                                    label={`${formatLabel(stage.layout)} screens`}
                                />
                            </span>
                            <span className="flex min-w-40 flex-col">
                                <span className="font-medium">{stage.name}</span>
                                <span className="font-mono text-text-2">
                                    {formatLabel(stage.layout)}
                                </span>
                            </span>
                            <span className="flex min-w-40 flex-1 flex-col">
                                <span>
                                    {!published
                                        ? 'No release published'
                                        : project.customRenderUrl || !version
                                          ? 'Published'
                                          : versionName(version) + ' in the Gallery'}
                                </span>
                                <span className="text-text-2">
                                    {!published
                                        ? 'The Gallery does not list this format.'
                                        : walls
                                          ? `On ${walls} ${walls === 1 ? 'wall' : 'walls'}`
                                          : 'Not on any wall'}
                                    {version && version.branchName !== 'main' && (
                                        <>
                                            {' · from '}
                                            <span className="font-mono">{version.branchName}</span>
                                        </>
                                    )}
                                </span>
                            </span>
                            <span className="flex flex-wrap items-center gap-2">
                                {published && !project.customRenderUrl && (
                                    <Button
                                        variant="ghost"
                                        nativeButton={false}
                                        render={
                                            <Link
                                                to="/quarry/view/$projectId/$commitId"
                                                params={{ projectId, commitId: published }}
                                            />
                                        }
                                    >
                                        <EyeIcon /> Preview
                                    </Button>
                                )}
                                {published && mayPublish && (
                                    <Button
                                        variant="ghost"
                                        onClick={() => setUnpublishing(stage.id)}
                                    >
                                        Unpublish…
                                    </Button>
                                )}
                                {mayPublish && (
                                    <Button
                                        variant="outline"
                                        onClick={() => setPublishing(stage.id)}
                                    >
                                        Publish…
                                    </Button>
                                )}
                            </span>
                        </li>
                    );
                })}
            </ul>
            {publishing && (
                <PublishDialog
                    projectId={projectId}
                    stageId={publishing}
                    branch={branch ?? ''}
                    onClose={() => setPublishing(undefined)}
                />
            )}
            {unpublishing && (
                <UnpublishDialog
                    projectId={projectId}
                    stageId={unpublishing}
                    onClose={() => setUnpublishing(undefined)}
                />
            )}
        </section>
    );
}

/** One branch's history: its slide versions in this format, then its code history. */
function BranchHistory({
    projectId,
    branch,
    stageId,
    versions,
    loading,
    editor
}: {
    projectId: string;
    branch: SourceBranch;
    stageId: string;
    versions: Version[];
    loading: boolean;
    editor: boolean;
}) {
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const id = branch.key ? projectId + ':' + branch.key : projectId;
    const [renaming, setRenaming] = useState(false);
    const [archiving, setArchiving] = useState(false);
    const [all, setAll] = useState(false);
    const tree = useQuery({
        queryKey: ['workspace-tree', id],
        queryFn: () => workspace<Tree>(id, 'tree'),
        enabled: editor,
        retry: false
    });
    const code = useQuery({
        queryKey: ['workspace-history', id, tree.data?.version],
        queryFn: () => workspace<string[]>(id, 'history'),
        enabled: editor && !!tree.data?.commit,
        retry: false
    });
    const changeRef = useMutation({
        mutationFn: async (change: { name: string } | { hidden: boolean }) => {
            const base = await workspace<Tree>(id, 'tree');
            return workspace<Tree>(id, 'branch-ref', 'PUT', { version: base.version, ...change });
        },
        onSuccess: (_next, change) => {
            void queryClient.invalidateQueries({ queryKey: ['workspace-branches', projectId] });
            void queryClient.invalidateQueries({ queryKey: ['workspace-tree', id] });
            void queryClient.invalidateQueries({ queryKey: ['projects', projectId] });
            toast.success(
                'name' in change
                    ? 'Branch renamed in Vizzy and in Git'
                    : change.hidden
                      ? branch.name + ' is archived'
                      : branch.name + ' is restored'
            );
            setRenaming(false);
            setArchiving(false);
        },
        onError: (e) => toast.error(e.message)
    });
    const edit = useMutation({
        mutationFn: (version: Version) =>
            $createBranchHead({ data: { projectId, sourceCommitId: version.id } }),
        onSuccess: (commitId, version) => {
            toast.success('Opened a branch from ' + versionName(version) + '. Main is unchanged.');
            void queryClient.invalidateQueries({ queryKey: ['workspace-branches', projectId] });
            const slideId = version.content.slides[0]?.id ?? 'default';
            void navigate({
                to: '/quarry/editor/$projectId/$commitId/$slideId',
                params: { projectId, commitId, slideId },
                search: { mode: 'slides' }
            });
        },
        onError: (e) => toast.error(e.message)
    });
    const shown = all ? versions : versions.slice(0, 8);
    return (
        <section aria-labelledby="branch-history">
            <SectionHead
                id="branch-history"
                title={
                    <>
                        History of <span className="font-mono">{branch.name}</span>
                    </>
                }
                aside={
                    editor && (
                        <span className="flex items-center gap-1">
                            {branch.archived ? (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={changeRef.isPending}
                                    onClick={() => changeRef.mutate({ hidden: false })}
                                >
                                    <ArrowCounterClockwiseIcon /> Restore
                                </Button>
                            ) : (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    nativeButton={false}
                                    render={
                                        <Link
                                            {...editLink(projectId, 'slides', {
                                                branch: branch.key,
                                                format: stageId
                                            })}
                                        />
                                    }
                                >
                                    <PencilSimpleIcon /> Open in Edit
                                </Button>
                            )}
                            {!!branch.key && !branch.archived && (
                                <DropdownMenu>
                                    <DropdownMenuTrigger
                                        render={
                                            <Button
                                                variant="ghost"
                                                size="icon-sm"
                                                aria-label={'More for ' + branch.name}
                                            />
                                        }
                                    >
                                        <DotsThreeIcon />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                        <DropdownMenuItem onClick={() => setRenaming(true)}>
                                            <PencilSimpleIcon /> Rename…
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => setArchiving(true)}>
                                            <ArchiveIcon /> Archive…
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            )}
                        </span>
                    )
                }
            />
            {branch.archived && (
                <p className="mb-3 text-text-2">
                    Archived: it is not in Git. Its versions and releases stay, and Restore brings
                    it back.
                </p>
            )}
            {loading ? (
                <Skeleton className="h-48" />
            ) : versions.length === 0 ? (
                <EmptyState
                    icon={GitBranchIcon}
                    title="No slide versions on this branch"
                    body={
                        editor
                            ? 'Its code history is below. Open it in Edit to change its slides.'
                            : 'Nothing has been saved here yet.'
                    }
                />
            ) : (
                <ol aria-label={'Versions of ' + branch.name} className="flex flex-col">
                    {shown.map((v, index) => (
                        <li
                            key={v.id}
                            className="reveal-host grid grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-3 py-2"
                        >
                            <span aria-hidden className="relative flex h-full justify-center">
                                {index < shown.length - 1 && (
                                    <span className="absolute top-4 -bottom-2 w-px bg-line-2" />
                                )}
                                <span
                                    className={cn(
                                        'mt-1.5 size-2.5 border-2',
                                        v.working
                                            ? 'rounded-full border-text-2 bg-background'
                                            : v.pinnedBuild
                                              ? 'border-text bg-text'
                                              : 'rounded-full border-text bg-text'
                                    )}
                                />
                            </span>
                            <span className="min-w-0">
                                <span className="block font-medium">
                                    {versionName(v)}
                                    {!v.working && v.message && (
                                        <span className="font-normal text-text-2">
                                            {' '}
                                            · {v.message}
                                        </span>
                                    )}
                                </span>
                                <span className="block text-text-2">
                                    {v.authorEmail ?? 'Someone'} ·{' '}
                                    <DateDisplay value={v.updatedAt ?? v.createdAt} fallback="-" />
                                    {v.pinnedBuild && (
                                        <>
                                            {' · code '}
                                            <span className="font-mono">{v.pinnedBuild}</span>
                                        </>
                                    )}
                                    {v.working && ' · not a version yet'}
                                </span>
                            </span>
                            <span className="flex items-center gap-1">
                                {!v.working && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        nativeButton={false}
                                        render={
                                            <Link
                                                to="/quarry/view/$projectId/$commitId"
                                                params={{ projectId, commitId: v.id }}
                                            />
                                        }
                                    >
                                        View
                                    </Button>
                                )}
                                {editor && !v.working && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="reveal"
                                        disabled={edit.isPending}
                                        onClick={() => edit.mutate(v)}
                                    >
                                        Edit from here
                                    </Button>
                                )}
                            </span>
                        </li>
                    ))}
                </ol>
            )}
            {versions.length > shown.length && (
                <Button variant="link" onClick={() => setAll(true)}>
                    View all {versions.length}
                </Button>
            )}
            {versions.length > 0 && (
                <p className="mt-2 flex flex-wrap gap-x-5 text-text-2">
                    <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className="size-2.5 bg-text" />
                        Version with pinned code
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className="size-2.5 rounded-full bg-text" />
                        Saved in Vizzy
                    </span>
                </p>
            )}
            {editor && (
                <div className="mt-8 flex flex-col gap-3">
                    <h3 className="font-semibold">Code</h3>
                    {tree.isError ? (
                        <ErrorNotice
                            title="Code history is unavailable"
                            body={tree.error.message}
                        />
                    ) : !tree.data ? (
                        <Skeleton className="h-16" />
                    ) : !tree.data.commit ? (
                        <p className="text-text-2">No code versions yet.</p>
                    ) : (
                        <>
                            <p className="text-text-2">
                                Latest code version{' '}
                                <span className="font-mono">{tree.data.commit.slice(0, 10)}</span>
                                {tree.data.dirty ? ' · the shared draft has changes' : ''}
                                {tree.data.lastPush && <> · last push by {tree.data.lastPush.by}</>}
                            </p>
                            {code.data?.length ? (
                                <ol className="flex flex-col divide-y divide-line font-mono text-text-2">
                                    {code.data.slice(0, 10).map((line) => (
                                        <li key={line} className="py-1.5 break-all">
                                            {line}
                                        </li>
                                    ))}
                                </ol>
                            ) : null}
                            <WorkspaceActivity id={id} version={tree.data.version} />
                        </>
                    )}
                </div>
            )}
            {renaming && (
                <RenameBranch
                    name={branch.name}
                    pending={changeRef.isPending}
                    onClose={() => setRenaming(false)}
                    onRename={(name) => changeRef.mutate({ name })}
                />
            )}
            <ConfirmDialog
                open={archiving}
                onOpenChange={setArchiving}
                title={
                    <>
                        Archive <span className="font-mono">{branch.name}</span>?
                    </>
                }
                description="It leaves the branch list and its Git branch is removed. Its versions and releases stay, and you can restore it."
                confirmLabel="Archive"
                pending={changeRef.isPending}
                onConfirm={() => changeRef.mutate({ hidden: true })}
            />
        </section>
    );
}

function RenameBranch({
    name,
    pending,
    onClose,
    onRename
}: {
    name: string;
    pending: boolean;
    onClose: () => void;
    onRename: (name: string) => void;
}) {
    const [value, setValue] = useState(name);
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent size="sm">
                <DialogHeader>
                    <DialogTitle>
                        Rename <span className="font-mono">{name}</span>
                    </DialogTitle>
                </DialogHeader>
                <DialogBody>
                    <form
                        id="rename-branch"
                        onSubmit={(event) => {
                            event.preventDefault();
                            onRename(value.trim());
                        }}
                    >
                        <Field
                            id="branch-new-name"
                            label="New name"
                            help="Vizzy and Git both take the new name. History and releases stay."
                        >
                            <Input
                                id="branch-new-name"
                                aria-describedby={fieldDescription('branch-new-name')}
                                className="font-mono"
                                value={value}
                                onChange={(e) => setValue(e.target.value)}
                            />
                        </Field>
                    </form>
                </DialogBody>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        form="rename-branch"
                        disabled={pending || !value.trim() || value.trim() === name}
                    >
                        Rename
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

/** New branch: a paired branch from main's latest code version, made in Vizzy and in Git. */
function NewBranch({ projectId, onClose }: { projectId: string; onClose: (key?: string) => void }) {
    const [name, setName] = useState('');
    const tree = useQuery({
        queryKey: ['workspace-tree', projectId],
        queryFn: () => workspace<Tree>(projectId, 'tree')
    });
    const queryClient = useQueryClient();
    const create = useMutation({
        mutationFn: () =>
            workspace<SourceBranch>(projectId, 'branches', 'POST', {
                version: tree.data!.version,
                name: name.trim()
            }),
        onSuccess: (branch) => {
            toast.success('Branch created in Vizzy and in Git, from main');
            void queryClient.invalidateQueries({ queryKey: ['workspace-branches', projectId] });
            onClose(branch.key);
        },
        onError: (e) => toast.error(e.message)
    });
    const blocked = !tree.data || tree.data.dirty || !tree.data.commit;
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent size="sm">
                <DialogHeader>
                    <DialogTitle>New branch</DialogTitle>
                </DialogHeader>
                <DialogBody>
                    <form
                        id="new-branch"
                        onSubmit={(event) => {
                            event.preventDefault();
                            create.mutate();
                        }}
                    >
                        <Field
                            id="branch-name"
                            label="Name"
                            help={
                                !tree.data
                                    ? 'Checking main…'
                                    : tree.data.dirty
                                      ? 'Save main’s code as a version first.'
                                      : !tree.data.commit
                                        ? 'Make the first version on main first.'
                                        : 'From main at ' + tree.data.commit.slice(0, 10) + '.'
                            }
                        >
                            <Input
                                id="branch-name"
                                aria-describedby={fieldDescription('branch-name')}
                                className="font-mono"
                                placeholder="your-name/topic"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </Field>
                    </form>
                </DialogBody>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onClose()}>
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        form="new-branch"
                        disabled={blocked || !name.trim() || create.isPending}
                    >
                        Create branch
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

/** S13: clone address and command, one-hour password, local preview with linked media. */
function LocalDevelopment({ projectId }: { projectId: string }) {
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const { branch } = Route.useSearch();
    const id = branch ? projectId + ':' + branch : projectId;
    const queryClient = useQueryClient();
    const editor = canEditIn(project, user);
    const branches = useBranches(projectId);
    const tree = useQuery({
        queryKey: ['workspace-tree', id],
        queryFn: () => workspace<Tree>(id, 'tree'),
        enabled: editor
    });
    const [busy, setBusy] = useState(false);
    if (!editor)
        return (
            <EmptyState
                icon={LockSimpleIcon}
                title="Local development is for editors"
                body="Ask an owner of this project to make you an editor."
            />
        );
    if (tree.isError)
        return (
            <ErrorNotice
                title="Git is unavailable"
                body={tree.error.message}
                onRetry={() => void tree.refetch()}
            />
        );
    if (!tree.data || !branches.data) return <Skeleton className="h-64" />;
    const base = tree.data;
    const action = async (f: () => Promise<void>) => {
        setBusy(true);
        try {
            await f();
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(false);
            void queryClient.invalidateQueries({ queryKey: ['workspace-tree', id] });
            void queryClient.invalidateQueries({ queryKey: ['workspace-branches', projectId] });
        }
    };
    return (
        <WorkspaceGit
            refs={branches.data}
            projectId={projectId}
            tree={base}
            blocked={busy}
            action={action}
            initialize={() =>
                void action(async () => {
                    await workspace<Tree>(id, 'initialize', 'POST', { version: base.version });
                    toast.success('Created the first version on main');
                })
            }
        />
    );
}
