import {
    ArrowLeftIcon,
    ActivityIcon,
    FolderIcon,
    GlobeIcon,
    GitBranchIcon,
    ImageIcon,
    UsersIcon,
    PulseIcon,
    CodeIcon
} from '@phosphor-icons/react';
import { authQueryOptions, authSessionQueryOptions } from '@repo/auth/tanstack/queries';
import { Badge } from '@repo/ui/components/badge';
import { Button } from '@repo/ui/components/button';
import { Tabs, TabsList, TabsTrigger } from '@repo/ui/components/tabs';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import {
    createFileRoute,
    Link,
    Outlet,
    useLocation,
    useNavigate,
    useRouterState
} from '@tanstack/react-router';
import { motion } from 'motion/react';
import { toast } from 'sonner';

import { ProjectDeployment } from '~/components/ProjectDeployment';
import { canPublishProject, canViewProjectAudits, isAdmin } from '~/lib/authz';
import { confirmPublication } from '~/lib/publicationImpact';
import { SubHeaderSlotOutlet, SubHeaderSlotProvider } from '~/lib/subHeaderSlot';
import { $publishCommit, $publishCustomRenderProject } from '~/server/projects.fns';
import { projectQueryOptions } from '~/server/projects.queries';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId')({
    loader: async ({ context, params }) => {
        const project = await context.queryClient.ensureQueryData(
            projectQueryOptions(params.projectId)
        );
        return {
            projectName: project?.name ?? 'Project'
        };
    },
    component: ProjectLayout,
    head: ({ loaderData }) => ({
        meta: [{ title: `${loaderData?.projectName ?? 'Project'} · Quarry · Vizzy Studio` }]
    })
});

const TAB_ORDER = {
    info: 0,
    permissions: 1,
    commits: 2,
    audits: 3,
    assets: 4,
    controller: 5,
    code: 6,
    runtime: 7
} as const;
type TabKey = keyof typeof TAB_ORDER;

const ALL_TABS: { key: TabKey; label: string; to: string; icon: any }[] = [
    { key: 'info', label: 'Project Info', to: '.', icon: FolderIcon },
    { key: 'permissions', label: 'Permissions', to: './permissions', icon: UsersIcon },
    { key: 'commits', label: 'Stages', to: './commits', icon: GitBranchIcon },
    { key: 'audits', label: 'Audits', to: './audits', icon: ActivityIcon },
    { key: 'assets', label: 'Assets', to: './assets', icon: ImageIcon },
    { key: 'code', label: 'Code', to: './code', icon: CodeIcon },
    { key: 'runtime', label: 'Runtime', to: './runtime', icon: PulseIcon },
    { key: 'controller', label: 'Controller', to: './controller_editor', icon: CodeIcon }
];

const CUSTOM_RENDER_HIDDEN_TABS: ReadonlySet<TabKey> = new Set(['commits']);

const TAB_SUBHEADERS: Record<TabKey, { title: string; description?: string }> = {
    info: {
        title: 'Project Information',
        description: 'Manage projects metadata and gallery images.'
    },
    permissions: {
        title: 'Collaborators',
        description: 'Manage who can view or edit this project.'
    },
    commits: {
        title: 'Stages',
        description: 'Manage stage layouts, histories, and published presentation revisions.'
    },
    audits: {
        title: 'Audit Log',
        description: 'A record of all changes made to this project.'
    },
    assets: {
        title: 'Project Media',
        description: 'Manage the media assets associated with this project.'
    },
    code: {
        title: 'Code',
        description: 'Create reusable elements, slides and application services.'
    },
    runtime: {
        title: 'Runtime',
        description: 'Inspect published revisions, wall bindings and project services.'
    },
    controller: {
        title: 'Controller Editor',
        description: 'Edit the custom controller for this project.'
    }
};

const slidePanelVariants = {
    enter: () => ({
        opacity: 0,
        filter: 'blur(2px)'
    }),
    center: {
        opacity: 1,
        filter: 'blur(0px)'
    },
    exit: () => ({
        opacity: 0,
        filter: 'blur(2px)'
    })
};

function getTabFromPath(pathname: string): TabKey {
    if (pathname.endsWith('/permissions')) return 'permissions';
    if (pathname.endsWith('/commits')) return 'commits';
    if (pathname.endsWith('/audits')) return 'audits';
    if (pathname.endsWith('/assets')) return 'assets';
    if (pathname.endsWith('/controller_editor')) return 'controller';
    if (pathname.endsWith('/runtime')) return 'runtime';
    if (pathname.endsWith('/code')) return 'code';
    return 'info';
}

function ProjectLayout() {
    const { projectId } = Route.useParams();
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const { data: sessionData } = useQuery(authSessionQueryOptions());
    const location = useLocation();
    const navigate = useNavigate();
    const currentTab = getTabFromPath(location.pathname);
    const coding = currentTab === 'code';
    const sourceBranch = new URLSearchParams(location.searchStr).get('branch');
    const hasCustomRender = !!project.customRenderUrl;
    const defaultStage =
        project.stages.find(({ id }) => id === project.defaultStageId) ?? project.stages[0];
    const canPublish = canPublishProject(user);
    const canViewAudit = canViewProjectAudits(user);
    const tabs = (
        hasCustomRender ? ALL_TABS.filter((t) => !CUSTOM_RENDER_HIDDEN_TABS.has(t.key)) : ALL_TABS
    )
        .filter(
            (t) =>
                (t.key !== 'code' && t.key !== 'runtime') ||
                isAdmin(user?.role) ||
                project.collaborators.some(
                    (c) => c.email === user?.email && ['owner', 'editor'].includes(c.role)
                )
        )
        .filter((t) => t.key !== 'controller' || isAdmin(user?.role))
        .filter((t) => t.key !== 'audits' || canViewAudit);
    const queryClient = useQueryClient();
    const impersonatedBy =
        sessionData?.session && typeof sessionData.session === 'object'
            ? (sessionData.session as { impersonatedBy?: unknown }).impersonatedBy
            : null;
    const isImpersonating = typeof impersonatedBy === 'string' && impersonatedBy.length > 0;

    const publishCustomRender = useMutation({
        mutationFn: () =>
            $publishCustomRenderProject({ data: { projectId, stageId: defaultStage.id } }),
        onError: (e) => toast.error(e.message),
        onSuccess: () => {
            toast.success('Project published');
            queryClient.invalidateQueries({ queryKey: ['projects'] });
        }
    });

    const unpublishCustomRender = useMutation({
        mutationFn: () => {
            if (!defaultStage) throw new Error('Default stage not found');
            return $publishCommit({
                data: {
                    projectId,
                    stageId: defaultStage.id,
                    commitId: null,
                    expectedPublished: defaultStage.publishedCommitId ?? null,
                    expectedPrimary: true
                }
            });
        },
        onError: (e) => toast.error(e.message),
        onSuccess: () => {
            toast.success('Project unpublished');
            queryClient.invalidateQueries({ queryKey: ['projects'] });
        }
    });

    const resolvedPathname = useRouterState({
        select: (s) => s.location.pathname
    });

    return (
        <SubHeaderSlotProvider>
            <div
                className={`flex h-full flex-col overflow-hidden pb-14 ${isImpersonating ? 'pt-24' : 'pt-14'}`}
            >
                <div
                    className={
                        coding
                            ? 'mx-auto w-full max-w-screen-2xl shrink-0 px-3 pt-2 sm:px-6'
                            : 'mx-auto w-full max-w-6xl shrink-0 px-6 pt-4'
                    }
                >
                    <div
                        className={
                            coding ? 'mb-1 flex items-center gap-3' : 'mb-6 flex items-center gap-3'
                        }
                    >
                        <Button
                            render={<Link to="/quarry" />}
                            variant="ghost"
                            size="icon-sm"
                            nativeButton={false}
                            className="w-5 justify-start"
                        >
                            <ArrowLeftIcon />
                        </Button>
                        <h2 className="min-w-0 truncate text-xl font-semibold">{project.name}</h2>
                        {currentTab !== 'code' && tabs.some((tab) => tab.key === 'code') && (
                            <Button
                                size="sm"
                                variant="outline"
                                className="order-last ml-auto"
                                nativeButton={false}
                                render={
                                    <a
                                        aria-label="Clone repository"
                                        href={'/quarry/projects/' + projectId + '/code?git=1'}
                                    />
                                }
                            >
                                <GitBranchIcon />
                                Clone repository
                            </Button>
                        )}
                        {defaultStage?.publishedCommitId && (
                            <Badge variant="default" className="text-xs">
                                Default stage published
                            </Badge>
                        )}
                        {hasCustomRender &&
                            !isImpersonating &&
                            canPublish &&
                            (defaultStage?.publishedCommitId ? (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="ml-auto"
                                    disabled={unpublishCustomRender.isPending}
                                    onClick={() =>
                                        void confirmPublication(
                                            projectId,
                                            defaultStage.id,
                                            'unpublish',
                                            'Unpublish this project?',
                                            defaultStage.publishedCommitId ?? null,
                                            true
                                        )
                                            .then((ok) => {
                                                if (ok) unpublishCustomRender.mutate();
                                            })
                                            .catch((e) => toast.error(e.message))
                                    }
                                >
                                    <GlobeIcon weight="bold" /> Unpublish
                                </Button>
                            ) : (
                                <Button
                                    variant="default"
                                    size="sm"
                                    className="ml-auto"
                                    disabled={publishCustomRender.isPending}
                                    onClick={() =>
                                        void confirmPublication(
                                            projectId,
                                            defaultStage.id,
                                            'publish',
                                            'Publish this project?',
                                            null,
                                            true
                                        )
                                            .then((ok) => {
                                                if (ok) publishCustomRender.mutate();
                                            })
                                            .catch((e) => toast.error(e.message))
                                    }
                                >
                                    <GlobeIcon weight="bold" /> Publish
                                </Button>
                            ))}
                    </div>

                    <Tabs
                        value={currentTab}
                        onValueChange={(value) => {
                            const tab = tabs.find((t) => t.key === value);
                            if (tab) {
                                navigate({
                                    from: '/quarry/projects/$projectId',
                                    to: tab.to,
                                    search:
                                        sourceBranch &&
                                        (tab.key === 'runtime' || tab.key === 'code')
                                            ? { branch: sourceBranch }
                                            : {}
                                });
                            }
                        }}
                        className="mb-0 scrollbar-none overflow-x-auto"
                    >
                        <TabsList variant="line">
                            {tabs.map((tab) => (
                                <TabsTrigger key={tab.key} value={tab.key}>
                                    <span className="flex items-center gap-1.5">
                                        <tab.icon size={14} />
                                        {tab.label}
                                    </span>
                                </TabsTrigger>
                            ))}
                        </TabsList>
                    </Tabs>

                    {!coding && (
                        <div className="mt-6 flex items-start justify-between">
                            <div>
                                <h3 className="text-base font-medium">
                                    {TAB_SUBHEADERS[currentTab].title}
                                </h3>
                                {TAB_SUBHEADERS[currentTab].description && (
                                    <p className="mt-1 text-sm text-muted-foreground">
                                        {TAB_SUBHEADERS[currentTab].description}
                                    </p>
                                )}
                            </div>
                            <SubHeaderSlotOutlet />
                        </div>
                    )}
                </div>

                <div
                    className={
                        coding
                            ? 'relative mx-auto min-h-0 w-full max-w-screen-2xl flex-1'
                            : 'relative mx-auto min-h-0 w-full max-w-6xl flex-1'
                    }
                >
                    {!coding && (
                        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-linear-to-b from-background to-transparent" />
                    )}
                    <div
                        data-scroll-restoration-id="project-content"
                        className={
                            coding
                                ? 'h-full overflow-auto px-3 py-3 sm:px-6'
                                : 'h-full scrollbar-none overflow-y-auto px-6 pt-8 pb-6'
                        }
                    >
                        <div
                            className={
                                coding
                                    ? 'relative grid h-full grid-cols-1 grid-rows-1'
                                    : 'relative grid'
                            }
                        >
                            {/* Exiting outlets also resolve the incoming route. Mount one panel only. */}
                            <motion.div
                                // Share the workspace wrapper while switching between Code and Runtime.
                                key={
                                    coding || currentTab === 'runtime'
                                        ? 'workspace'
                                        : resolvedPathname
                                }
                                className="col-start-1 row-start-1 min-h-0 w-full min-w-0"
                                variants={slidePanelVariants}
                                initial="enter"
                                animate="center"
                                exit="exit"
                                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                            >
                                {currentTab === 'info' && tabs.some((t) => t.key === 'runtime') && (
                                    <ProjectDeployment id={projectId} />
                                )}
                                <Outlet />
                            </motion.div>
                        </div>
                    </div>
                    {!coding && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-6 bg-linear-to-t from-background to-transparent" />
                    )}
                </div>
            </div>
        </SubHeaderSlotProvider>
    );
}
