import { WarningIcon, XCircleIcon } from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { DateDisplay } from '@repo/ui/components/date-display';
import { PageHead, SectionHead } from '@repo/ui/components/page-head';
import { cn } from '@repo/ui/lib/utils';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { ProjectForm } from '~/components/ProjectForm';
import { PublishDialog, useMayPublish } from '~/components/PublishDialog';
import { lastEditMode, STUDIO_PAGE, useStudioFormat } from '~/components/StudioShell';
import { canViewProjectAudits, isAdmin } from '~/lib/authz';
import { canEditIn } from '~/lib/projectRole';
import { editLink } from '~/lib/studioLinks';
import { releaseName, versionName, versionsOf } from '~/lib/versions';
import { workspace } from '~/lib/workspaceClient';
import { $updateProject } from '~/server/projects.fns';
import { commitsQueryOptions, projectQueryOptions } from '~/server/projects.queries';
import type { deployment } from '~/server/workspace/deployment';
import type { deploymentOverview } from '~/server/workspace/deploymentOverview';

export const Route = createFileRoute('/_auth/quarry/projects/$projectId/')({
    loader: async ({ context, params }) => {
        const project = await context.queryClient.ensureQueryData(
            projectQueryOptions(params.projectId)
        );
        return { projectName: project?.name ?? 'Project' };
    },
    head: ({ loaderData }) => ({
        meta: [{ title: `${loaderData?.projectName ?? 'Project'} · Vizzy Studio` }]
    }),
    component: Overview
});

type Deployment = ReturnType<typeof deploymentOverview<Awaited<ReturnType<typeof deployment>>>>;

/** S04 Overview (decision 57): details beside what needs attention and recent activity. */
function Overview() {
    const { projectId } = Route.useParams();
    const { branch } = Route.useSearch();
    const queryClient = useQueryClient();
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const stageId = useStudioFormat(project);
    const stage = project.stages.find((s) => s.id === stageId)!;
    const editor = canEditIn(project, user);
    const commits = useQuery(commitsQueryOptions(projectId, stageId));
    const versions = commits.data ? versionsOf(commits.data, stage) : [];
    const release = versions.find((v) => v.id === stage.publishedCommitId);
    const draft = versions.find((v) => v.working && !v.workspaceBranch);

    const baseline = useRef(project);
    const mutation = useMutation({
        mutationFn: (data: Parameters<typeof $updateProject>[0]['data']) =>
            $updateProject({ data }),
        onSuccess: (_result, data) => {
            const { expected: _expected, id: _id, ...changes } = data;
            baseline.current = { ...baseline.current, ...changes };
            void queryClient.invalidateQueries({ queryKey: ['projects'] });
        },
        onError: (e) => toast.error(e.message)
    });

    const releaseLine = !stage.publishedCommitId
        ? 'No release yet'
        : project.customRenderUrl || !release
          ? 'In the Gallery'
          : releaseName(release) + ' is in the Gallery';

    return (
        <div className={cn(STUDIO_PAGE, 'flex flex-col gap-8')}>
            <PageHead
                title={project.name}
                description={
                    <>
                        {draft?.updatedAt && (
                            <>
                                Shared draft saved{' '}
                                <DateDisplay value={draft.updatedAt} fallback="" />
                                {' · '}
                            </>
                        )}
                        {releaseLine}
                    </>
                }
                actions={
                    project.customRenderUrl ? null : editor ? (
                        <Button
                            size="lg"
                            nativeButton={false}
                            render={
                                <Link
                                    {...editLink(projectId, lastEditMode(projectId), {
                                        branch,
                                        format: stageId
                                    })}
                                />
                            }
                        >
                            {draft?.updatedAt ? 'Resume editing' : 'Open editor'}
                        </Button>
                    ) : (
                        // A project viewer looks at the slides in a read-only editor (decision 100).
                        <Button
                            size="lg"
                            variant="outline"
                            nativeButton={false}
                            render={
                                <Link {...editLink(projectId, 'slides', { format: stageId })} />
                            }
                        >
                            View slides
                        </Button>
                    )
                }
            />
            <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
                {editor ? (
                    <ProjectForm
                        key={projectId}
                        projectId={projectId}
                        defaultValues={{
                            name: project.name,
                            authorOrganisation: project.authorOrganisation,
                            description: project.description,
                            tags: project.tags,
                            visibility: project.visibility,
                            heroImages: project.heroImages,
                            customControlUrl: project.customControlUrl ?? '',
                            customRenderUrl: project.customRenderUrl ?? '',
                            customRenderCompat: project.customRenderCompat ?? false,
                            customRenderProxy: project.customRenderProxy ?? false,
                            collaborators: project.collaborators
                        }}
                        onSubmit={({ collaborators: _collaborators, layout: _layout, ...data }) => {
                            const patch = Object.fromEntries(
                                Object.entries(data)
                                    .map(([k, v]) => [k, v ?? ''] as const)
                                    .filter(
                                        ([k, v]) =>
                                            JSON.stringify(v) !==
                                            JSON.stringify(
                                                Reflect.get(baseline.current, k) ??
                                                    (typeof v === 'boolean' ? false : '')
                                            )
                                    )
                            );
                            if (!Object.keys(patch).length) return;
                            const expected = Object.fromEntries(
                                Object.keys(patch).map((k) => [
                                    k,
                                    Reflect.get(baseline.current, k) ?? null
                                ])
                            );
                            mutation.mutate({ ...patch, id: projectId, expected });
                        }}
                        isSubmitting={mutation.isPending}
                        submitLabel="Save changes"
                        autoSave
                        autoSaveDelayMs={1200}
                    />
                ) : (
                    <ReadOnlyDetails project={project} />
                )}
                <aside className="flex flex-col gap-8">
                    {editor && <NeedsAttention projectId={projectId} stageId={stageId} />}
                    <section aria-labelledby="recent-activity">
                        <SectionHead
                            id="recent-activity"
                            title="Recent activity"
                            aside={
                                <span className="flex gap-3">
                                    <Link
                                        to="/quarry/projects/$projectId/versions"
                                        params={{ projectId }}
                                        className="hover:text-text"
                                    >
                                        View all
                                    </Link>
                                    {canViewProjectAudits(user) && (
                                        <Link
                                            to="/quarry/projects/$projectId/audits"
                                            params={{ projectId }}
                                            className="hover:text-text"
                                        >
                                            Audit log
                                        </Link>
                                    )}
                                </span>
                            }
                        />
                        {commits.isPending ? (
                            <p className="text-text-2">Loading…</p>
                        ) : (
                            <ul className="flex flex-col divide-y divide-line">
                                {versions.slice(0, 5).map((v) => (
                                    <li
                                        key={v.id}
                                        className="flex items-baseline justify-between gap-3 py-2"
                                    >
                                        <span className="min-w-0">
                                            <span className="font-medium">
                                                {(v.authorEmail ?? 'Someone').split('@')[0]}
                                            </span>{' '}
                                            {v.working
                                                ? 'edited the shared draft'
                                                : 'saved ' + versionName(v).toLowerCase()}
                                        </span>
                                        <DateDisplay
                                            className="shrink-0 text-text-2"
                                            value={v.updatedAt ?? v.createdAt}
                                            fallback=""
                                        />
                                    </li>
                                ))}
                                {!versions.length && (
                                    <li className="py-2 text-text-2">Nothing saved yet.</li>
                                )}
                            </ul>
                        )}
                    </section>
                </aside>
            </div>
        </div>
    );
}

/** Viewers read the details; only editors change them. */
function ReadOnlyDetails({
    project
}: {
    project: { authorOrganisation: string; description: string; tags: string[] };
}) {
    return (
        <section aria-labelledby="project-details" className="flex flex-col gap-4">
            <SectionHead id="project-details" title="Details" />
            <dl className="grid gap-4 md:grid-cols-2">
                <div>
                    <dt className="text-text-2">Organisation</dt>
                    <dd>{project.authorOrganisation || '—'}</dd>
                </div>
                <div>
                    <dt className="text-text-2">Tags</dt>
                    <dd>{project.tags.join(', ') || '—'}</dd>
                </div>
                <div className="md:col-span-2">
                    <dt className="text-text-2">Description</dt>
                    <dd className="whitespace-pre-wrap">{project.description || '—'}</dd>
                </div>
            </dl>
        </section>
    );
}

/**
 * Needs attention, with the publication overview (STU-P-18): walls showing the release,
 * services running, walls left on an earlier release and per-version problems.
 */
function NeedsAttention({ projectId, stageId }: { projectId: string; stageId: string }) {
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const mayPublish = useMayPublish();
    const [publishing, setPublishing] = useState(false);
    const { data, error } = useQuery({
        queryKey: ['workspace-runtime', projectId],
        queryFn: () => workspace<Deployment>(projectId, 'runtime'),
        refetchInterval: 30000,
        retry: false
    });
    if (error) return null;
    const released = new Set(data?.stages.map((s) => s.commit).filter(Boolean));
    const earlier = data?.walls.filter((w) => !released.has(w.commit)).length ?? 0;
    const problems = data?.revisions.filter((r) => r.problem) ?? [];
    const running = data?.services.filter((s) => s.status === 'Running').length ?? 0;
    const items = [
        ...(earlier
            ? [
                  {
                      key: 'earlier',
                      tone: 'warn' as const,
                      text: `${earlier} ${earlier === 1 ? 'wall shows' : 'walls show'} an earlier release.`,
                      action: mayPublish && (
                          <Button variant="outline" size="sm" onClick={() => setPublishing(true)}>
                              Publish…
                          </Button>
                      )
                  }
              ]
            : []),
        ...problems.map((r) => ({
            key: r.commit,
            tone: 'err' as const,
            text: r.problem,
            action: (
                <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={
                        <Link to="/quarry/projects/$projectId/versions" params={{ projectId }} />
                    }
                >
                    Review
                </Button>
            )
        }))
    ];
    return (
        <section aria-labelledby="needs-attention">
            <SectionHead id="needs-attention" title="Needs attention" />
            {!data ? (
                <p className="text-text-2">Checking walls and services…</p>
            ) : (
                <>
                    <p className="mb-2 text-text-2">
                        {data.walls.length
                            ? `On ${data.walls.length} ${data.walls.length === 1 ? 'wall' : 'walls'}`
                            : 'Not on any wall'}
                        {data.services.length > 0 &&
                            ` · ${running} of ${data.services.length} services running`}
                        {isAdmin(user?.role) && (
                            <>
                                {' · '}
                                <Link
                                    to="/quarry/projects/$projectId/run"
                                    params={{ projectId }}
                                    className="underline hover:text-text"
                                >
                                    Run
                                </Link>
                            </>
                        )}
                    </p>
                    {items.length ? (
                        <ul className="flex flex-col divide-y divide-line">
                            {items.map((item) => (
                                <li key={item.key} className="flex items-start gap-3 py-2">
                                    <span className="min-w-0 flex-1">
                                        <span className="block">{item.text}</span>
                                        <span
                                            className={
                                                item.tone === 'err'
                                                    ? 'inline-flex items-center gap-1 text-err'
                                                    : 'inline-flex items-center gap-1 text-warn'
                                            }
                                        >
                                            {item.tone === 'err' ? (
                                                <XCircleIcon aria-hidden className="size-4" />
                                            ) : (
                                                <WarningIcon aria-hidden className="size-4" />
                                            )}
                                            {item.tone === 'err' ? 'Error' : 'Warning'}
                                        </span>
                                    </span>
                                    {item.action}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p>Nothing needs attention.</p>
                    )}
                </>
            )}
            {publishing && (
                <PublishDialog
                    projectId={projectId}
                    stageId={stageId}
                    onClose={() => setPublishing(false)}
                />
            )}
        </section>
    );
}
