import {
    ArchiveIcon,
    ArrowCounterClockwiseIcon,
    CaretDownIcon,
    CaretUpDownIcon,
    CheckIcon,
    DotsThreeVerticalIcon,
    EyeIcon,
    GlobeIcon,
    GlobeXIcon,
    ListIcon,
    MagnifyingGlassIcon,
    PlusIcon,
    SquaresFourIcon,
    UsersIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import type { ProjectDocument } from '@repo/db/documents';
import { Badge } from '@repo/ui/components/badge';
import AnimatedBlurPattern from '@repo/ui/components/blur-pattern';
import { Button } from '@repo/ui/components/button';
import { DateDisplay } from '@repo/ui/components/date-display';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@repo/ui/components/dropdown-menu';
import { EmptyState } from '@repo/ui/components/feedback';
import { Input } from '@repo/ui/components/input';
import { PageHead } from '@repo/ui/components/page-head';
import { ProjectImage } from '@repo/ui/components/project-image';
import { SegmentedControl, SegmentedControlItem } from '@repo/ui/components/segmented-control';
import { Skeleton } from '@repo/ui/components/skeleton';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow
} from '@repo/ui/components/table';
import { WallGlyph } from '@repo/ui/components/wall-glyph';
import { preferences } from '@repo/ui/lib/browser-storage';
import { cn } from '@repo/ui/lib/utils';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { UnpublishDialog, useMayPublish } from '~/components/PublishDialog';
import { hasPermission } from '~/lib/permissions';
import { CARD_FORMATS_CHARACTERS, formatsChip } from '~/lib/projectFormats';
import { projectRoleOf } from '~/lib/projectRole';
import { $archiveProject, $restoreProject } from '~/server/projects.fns';
import { projectsQueryOptions } from '~/server/projects.queries';

type Project = Omit<ProjectDocument, '_id' | '_version'>;
type Scope = 'all' | 'mine' | 'shared';
type Sort = 'recent' | 'name' | 'format';
type View = 'grid' | 'table';

export const Route = createFileRoute('/_auth/quarry/')({
    loader: ({ context }) => {
        void context.queryClient.ensureQueryData(projectsQueryOptions());
    },
    component: ProjectList,
    head: () => ({
        meta: [{ title: 'Projects · Vizzy Studio' }]
    })
});

const SORTS: Record<Sort, string> = { recent: 'Recent first', name: 'Name', format: 'Format' };

function defaultStageOf(project: Project) {
    return project.stages.find((s) => s.id === project.defaultStageId) ?? project.stages[0];
}

function screensOf(project: Project) {
    const layout = defaultStageOf(project)?.layout;
    return layout ? layout.columns * layout.rows : 0;
}

/** S01: every project the person can open, as art-led cards or as a table. */
function ProjectList() {
    const { data: user } = useSuspenseQuery(authQueryOptions());
    // Viewers open projects shared with them; creating one needs the Editor rung (PLT-10).
    const creates = hasPermission(user, 'projects.edit');
    const viewKey = `studio-projects-view:${user?.id ?? 'anyone'}`;
    const [view, setViewState] = useState<View>('grid');
    useEffect(() => {
        if (preferences.getItem(viewKey) === 'table') setViewState('table');
    }, [viewKey]);
    const setView = (next: View) => {
        setViewState(next);
        preferences.setItem(viewKey, next);
    };
    const [showArchived, setShowArchived] = useState(false);
    const [search, setSearch] = useState('');
    const [scope, setScope] = useState<Scope>('all');
    const [sort, setSort] = useState<Sort>('recent');
    const [reversed, setReversed] = useState(false);
    const { data: defaultProjects } = useSuspenseQuery(projectsQueryOptions(false));
    const { data: archivedProjects, isPending: archivedPending } = useQuery({
        ...projectsQueryOptions(true),
        enabled: showArchived
    });
    const loading = showArchived && archivedPending;
    const all = showArchived ? (archivedProjects ?? defaultProjects) : defaultProjects;
    const [unpublishing, setUnpublishing] = useState<{ projectId: string; stageId: string }>();
    const mayPublish = useMayPublish();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const invalidate = () => queryClient.invalidateQueries({ queryKey: ['projects'] });

    const archive = useMutation({
        mutationFn: (id: string) => $archiveProject({ data: { id } }),
        onSuccess: () => {
            toast.success('Project archived');
            void invalidate();
        },
        onError: (e) => toast.error(e.message)
    });
    const restore = useMutation({
        mutationFn: (id: string) => $restoreProject({ data: { id } }),
        onSuccess: () => {
            toast.success('Project restored');
            void invalidate();
        },
        onError: (e) => toast.error(e.message)
    });

    const query = search.trim().toLowerCase();
    const projects = all
        .filter((p) => {
            const role = projectRoleOf(p, user);
            if (scope === 'mine' && role !== 'owner') return false;
            if (scope === 'shared' && (!role || role === 'owner')) return false;
            if (!query) return true;
            return (
                p.name.toLowerCase().includes(query) ||
                p.authorOrganisation.toLowerCase().includes(query) ||
                p.tags.some((t) => t.toLowerCase().includes(query))
            );
        })
        .sort((a, b) => {
            const order =
                sort === 'name'
                    ? a.name.localeCompare(b.name)
                    : sort === 'format'
                      ? screensOf(b) - screensOf(a) || a.name.localeCompare(b.name)
                      : Number(b.updatedAt) - Number(a.updatedAt);
            return reversed ? -order : order;
        });

    const sortBy = (next: Sort) => {
        if (next === sort) setReversed(!reversed);
        else {
            setSort(next);
            setReversed(false);
        }
    };

    const menu = (project: Project, onArt = false) => {
        const stage = defaultStageOf(project);
        return (
            <DropdownMenu>
                <DropdownMenuTrigger
                    render={
                        <Button
                            variant={onArt ? 'secondary' : 'ghost'}
                            size="icon-sm"
                            aria-label={`More for ${project.name}`}
                        />
                    }
                >
                    <DotsThreeVerticalIcon />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                    <DropdownMenuItem
                        onClick={() =>
                            void navigate({
                                to: '/quarry/projects/$projectId',
                                params: { projectId: project.id }
                            })
                        }
                    >
                        <EyeIcon /> Open
                    </DropdownMenuItem>
                    {stage?.publishedCommitId ? (
                        mayPublish && (
                            <DropdownMenuItem
                                onClick={() =>
                                    setUnpublishing({ projectId: project.id, stageId: stage.id })
                                }
                            >
                                <GlobeXIcon /> Unpublish…
                            </DropdownMenuItem>
                        )
                    ) : (
                        <DropdownMenuItem disabled>
                            <GlobeIcon /> Publish (save a version first)
                        </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    {project.deletedAt ? (
                        <DropdownMenuItem onClick={() => restore.mutate(project.id)}>
                            <ArrowCounterClockwiseIcon /> Restore
                        </DropdownMenuItem>
                    ) : (
                        <DropdownMenuItem
                            variant="destructive"
                            onClick={() => archive.mutate(project.id)}
                        >
                            <ArchiveIcon /> Archive
                        </DropdownMenuItem>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
        );
    };

    const art = (project: Project, className: string) =>
        project.heroImages?.[0] ? (
            <ProjectImage
                src={project.heroImages[0]}
                alt=""
                className={className}
                imgClassName="object-cover"
                loading="lazy"
                fetchPriority="auto"
            />
        ) : (
            <AnimatedBlurPattern
                seed={project.name}
                width={400}
                height={225}
                className={className}
            />
        );

    const badges = (project: Project) => (
        <>
            {project.deletedAt && <Badge variant="secondary">Archived</Badge>}
            {/* Listing shows in the Gallery only once a release exists. */}
            {project.visibility === 'public' &&
                project.stages.some((stage) => stage.publishedCommitId) && (
                    <Badge variant="outline">Listed</Badge>
                )}
        </>
    );

    const sortHead = (key: Sort, label: string) => (
        <TableHead aria-sort={sort === key ? (reversed ? 'descending' : 'ascending') : 'none'}>
            <button
                type="button"
                className="inline-flex items-center gap-1 hover:text-text"
                onClick={() => sortBy(key)}
            >
                {label}
                <CaretUpDownIcon className="size-3" aria-hidden />
            </button>
        </TableHead>
    );

    return (
        <div className="mx-auto flex w-full max-w-screen-2xl flex-col gap-6 px-gutter py-10 max-md:px-4 max-md:py-6">
            <PageHead
                title="Projects"
                actions={
                    <div className="flex gap-2">
                        <Button
                            variant="outline"
                            nativeButton={false}
                            render={<Link to="/quarry/signage" />}
                        >
                            Signage loops
                        </Button>
                        {creates && (
                            <Button
                                nativeButton={false}
                                render={<Link to="/quarry/projects/new" />}
                            >
                                <PlusIcon /> New project
                            </Button>
                        )}
                    </div>
                }
            />
            <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-80 max-md:w-full">
                    <MagnifyingGlassIcon
                        className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-2"
                        aria-hidden
                    />
                    <Input
                        type="search"
                        aria-label="Search projects"
                        placeholder="Name, organisation or tag"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="pl-9"
                    />
                </div>
                <SegmentedControl
                    aria-label="Whose projects"
                    value={[scope]}
                    onValueChange={([next]) => next && setScope(next as Scope)}
                >
                    <SegmentedControlItem value="all">Mine and shared</SegmentedControlItem>
                    <SegmentedControlItem value="mine">Mine</SegmentedControlItem>
                    <SegmentedControlItem value="shared">Shared with me</SegmentedControlItem>
                </SegmentedControl>
                <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" />}>
                        <span className="sr-only">Sort by</span>
                        {SORTS[sort]}
                        <CaretDownIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                        {(Object.keys(SORTS) as Sort[]).map((key) => (
                            <DropdownMenuItem
                                key={key}
                                onClick={() => {
                                    setSort(key);
                                    setReversed(false);
                                }}
                            >
                                <span className="flex-1">{SORTS[key]}</span>
                                {sort === key && <CheckIcon />}
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuContent>
                </DropdownMenu>
                <Button
                    variant="ghost"
                    aria-pressed={showArchived}
                    onClick={() => setShowArchived(!showArchived)}
                >
                    <ArchiveIcon />
                    Show archived
                </Button>
                <span className="ml-auto text-text-2" aria-live="polite">
                    {projects.length} {projects.length === 1 ? 'project' : 'projects'}
                </span>
                <SegmentedControl
                    aria-label="View"
                    value={[view]}
                    onValueChange={([next]) => next && setView(next as View)}
                >
                    <SegmentedControlItem value="grid" aria-label="Cards" title="Cards">
                        <SquaresFourIcon />
                    </SegmentedControlItem>
                    <SegmentedControlItem value="table" aria-label="Table" title="Table">
                        <ListIcon />
                    </SegmentedControlItem>
                </SegmentedControl>
            </div>

            {loading ? (
                <div
                    className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-6"
                    aria-busy
                >
                    {Array.from({ length: 8 }, (_, i) => (
                        <div key={i} className="flex flex-col gap-2">
                            <Skeleton className="aspect-video w-full rounded-stage" />
                            <Skeleton className="h-4 w-2/3" />
                            <Skeleton className="h-3 w-1/2" />
                        </div>
                    ))}
                </div>
            ) : all.length === 0 ? (
                creates ? (
                    <EmptyState
                        title="Create your first project"
                        body="A project holds one presentation for the wall, with its media and its saved versions."
                        action={
                            <Button
                                nativeButton={false}
                                render={<Link to="/quarry/projects/new" />}
                            >
                                <PlusIcon /> New project
                            </Button>
                        }
                    />
                ) : (
                    <EmptyState
                        title="No projects shared with you yet"
                        body="Projects appear here when their owner adds you. Creating projects needs the Editor role; ask an administrator."
                    />
                )
            ) : projects.length === 0 ? (
                <EmptyState
                    icon={MagnifyingGlassIcon}
                    title="No projects match"
                    body="Try another name, organisation or tag, or show everyone's projects."
                    action={
                        <Button
                            variant="outline"
                            onClick={() => {
                                setSearch('');
                                setScope('all');
                            }}
                        >
                            Clear the search
                        </Button>
                    }
                />
            ) : view === 'grid' ? (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-x-6 gap-y-8">
                    {projects.map((project) => {
                        return (
                            <li
                                key={project.id}
                                className="reveal-host relative flex min-w-0 flex-col gap-1.5"
                            >
                                <Link
                                    to="/quarry/projects/$projectId"
                                    params={{ projectId: project.id }}
                                    className="group flex flex-col gap-2 rounded-stage focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                                >
                                    <span className="relative block overflow-hidden rounded-stage bg-stage">
                                        {art(
                                            project,
                                            'aspect-video w-full transition-transform group-hover:scale-[1.02]'
                                        )}
                                        <FormatsChip
                                            project={project}
                                            onArt
                                            className="absolute bottom-2 left-2"
                                        />
                                    </span>
                                    <span className="flex min-w-0 items-center gap-2">
                                        <span className="min-w-0 truncate font-semibold">
                                            {project.name}
                                        </span>
                                        {badges(project)}
                                    </span>
                                </Link>
                                <div className="flex items-center justify-between gap-3 text-text-2">
                                    <span className="min-w-0 truncate">
                                        {project.authorOrganisation}
                                    </span>
                                    <DateDisplay value={project.updatedAt} className="shrink-0" />
                                </div>
                                <div className="flex items-center justify-between gap-3 text-text-2">
                                    <span className="min-w-0 truncate">
                                        {project.tags.slice(0, 3).join(' · ')}
                                    </span>
                                    <span
                                        className="inline-flex shrink-0 items-center gap-1"
                                        title={`${project.collaborators.length} people`}
                                    >
                                        <UsersIcon aria-hidden />
                                        <span className="sr-only">People: </span>
                                        {project.collaborators.length}
                                    </span>
                                </div>
                                <span className="reveal absolute top-2 right-2">
                                    {menu(project, true)}
                                </span>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <div className="overflow-x-auto rounded-box border border-line">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="w-16">
                                    <span className="sr-only">Image</span>
                                </TableHead>
                                {sortHead('name', 'Name')}
                                {sortHead('format', 'Formats')}
                                <TableHead>Tags</TableHead>
                                <TableHead>People</TableHead>
                                {sortHead('recent', 'Updated')}
                                <TableHead className="w-12">
                                    <span className="sr-only">Actions</span>
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {projects.map((project) => {
                                return (
                                    <TableRow key={project.id}>
                                        <TableCell>
                                            <span className="block w-12 overflow-hidden rounded-ctl bg-stage">
                                                {art(project, 'aspect-video w-full')}
                                            </span>
                                        </TableCell>
                                        <TableCell>
                                            <span className="flex items-center gap-2">
                                                <Link
                                                    to="/quarry/projects/$projectId"
                                                    params={{ projectId: project.id }}
                                                    className="font-medium hover:underline"
                                                >
                                                    {project.name}
                                                </Link>
                                                {badges(project)}
                                            </span>
                                            <span className="block text-text-2">
                                                {project.authorOrganisation}
                                            </span>
                                        </TableCell>
                                        <TableCell>
                                            <FormatsChip project={project} />
                                        </TableCell>
                                        <TableCell>
                                            <span className="flex flex-wrap gap-1">
                                                {project.tags.slice(0, 3).map((tag) => (
                                                    <Badge key={tag} variant="outline">
                                                        {tag}
                                                    </Badge>
                                                ))}
                                            </span>
                                        </TableCell>
                                        <TableCell className="text-text-2">
                                            {project.collaborators.length}
                                        </TableCell>
                                        <TableCell className="text-text-2">
                                            <DateDisplay value={project.updatedAt} />
                                        </TableCell>
                                        <TableCell>{menu(project)}</TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                </div>
            )}
            {unpublishing && (
                <Suspense fallback={null}>
                    <UnpublishDialog
                        projectId={unpublishing.projectId}
                        stageId={unpublishing.stageId}
                        onClose={() => setUnpublishing(undefined)}
                    />
                </Suspense>
            )}
        </div>
    );
}

/**
 * All of a project's formats on one chip (decision 68, prototype `formatsChip`): the glyph of its
 * own wall, then each format, "16 × 4 · 2 × 2". On a card's art it keeps the dark tokens in both
 * themes, so it reads over bright pictures, and past the card's budget shows the first format and
 * "+N" with every format in its name and tooltip.
 */
function FormatsChip({
    project,
    onArt = false,
    className
}: {
    project: Project;
    onArt?: boolean;
    className?: string;
}) {
    const chip = formatsChip(project, onArt ? CARD_FORMATS_CHARACTERS : undefined);
    if (!chip) return onArt ? null : <span className="text-text-2">—</span>;
    return (
        <span
            data-slot="formats-chip"
            title={chip.more ? chip.label : undefined}
            className={cn(
                'inline-flex items-center gap-1.5 rounded-ctl border px-1.5 font-mono whitespace-nowrap',
                onArt
                    ? 'dark border-line-2 bg-scrim py-0.5 text-on-stage'
                    : 'border-line-2 text-text-2',
                className
            )}
        >
            <span className="sr-only">{chip.label}</span>
            {/* Not display: contents, which Chrome names despite aria-hidden. */}
            <span aria-hidden className="inline-flex items-center gap-1.5">
                <WallGlyph wall={chip.glyph} boxed className="h-3 w-18" />
                {chip.shown.map((format, i) => (
                    <span key={i} className="contents">
                        {i > 0 && <span className="opacity-60">·</span>}
                        {format}
                    </span>
                ))}
                {chip.more > 0 && <span>+{chip.more}</span>}
            </span>
        </span>
    );
}
