import {
    ArrowLeftIcon,
    PencilSimpleIcon,
    PlayIcon,
    PlusIcon,
    TrashIcon,
    UserPlusIcon,
    WarningCircleIcon
} from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import type { SignageSlideEntry } from '@repo/db/documents';
import { stageLayoutsEqual } from '@repo/db/schema';
import { Badge } from '@repo/ui/components/badge';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { Input } from '@repo/ui/components/input';
import { Label } from '@repo/ui/components/label';
import { PageHead } from '@repo/ui/components/page-head';
import { Status } from '@repo/ui/components/status';
import { Switch } from '@repo/ui/components/switch';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';

import { field } from '~/components/library/ProjectLibrary';
import { NewTabLink } from '~/components/NewTabLink';
import { SignageEntryList } from '~/components/SignageEntryList';
import { WallPresetPicker } from '~/components/WallPresetPicker';
import { canEditSlideshow, canManageSlideshow, managesAllSignage } from '~/lib/signageAccess';
import { adminWallsQueryOptions } from '~/server/admin.queries';
import { wallLayoutTemplatesQueryOptions } from '~/server/projects.queries';
import { $deleteSignageSlideshow, $updateSignageSlideshow } from '~/server/signage.fns';
import {
    signageEntryStatusQueryOptions,
    signageRuntimeStatusQueryOptions,
    signageSlideshowQueryOptions,
    signageSlideshowsQueryOptions,
    signageSourcesQueryOptions
} from '~/server/signage.queries';

export const Route = createFileRoute('/admin/signage/$slideshowId')({
    loader: ({ context, params }) =>
        Promise.all([
            context.queryClient.ensureQueryData(signageSlideshowQueryOptions(params.slideshowId)),
            context.queryClient.ensureQueryData(signageEntryStatusQueryOptions(params.slideshowId)),
            context.queryClient.ensureQueryData(wallLayoutTemplatesQueryOptions())
        ]),
    component: SignageDetail,
    head: () => ({ meta: [{ title: 'Signage loop · Operations · Vizzy' }] })
});

function SignageDetail() {
    const { slideshowId } = Route.useParams();
    const { data: slideshow } = useSuspenseQuery(signageSlideshowQueryOptions(slideshowId));
    return <SignageEditor key={`${slideshow.id}:${slideshow.updatedAt}`} initial={slideshow} />;
}

function SignageEditor({
    initial
}: {
    initial: Awaited<ReturnType<typeof import('~/server/signage.fns').$getSignageSlideshow>>;
}) {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const { data: persistedStatus } = useSuspenseQuery(signageEntryStatusQueryOptions(initial.id));
    const [draft, setDraft] = useState(initial);
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const globalManager = managesAllSignage(user);
    const canEdit = canEditSlideshow(user, initial);
    const canManage = canManageSlideshow(user, initial);
    const canDelete = canManage && !initial.enabled;
    const sourcesQuery = useQuery(signageSourcesQueryOptions(draft.layout));
    const runtimeQuery = useQuery(signageRuntimeStatusQueryOptions(initial.id));
    const wallsQuery = useQuery({
        ...adminWallsQueryOptions(),
        enabled: globalManager
    });
    const statusByEntryId = new Map(persistedStatus.map((status) => [status.entry.id, status]));
    const slidesInLoop = new Set(
        draft.entries.map((entry) => `${entry.projectId}:${entry.slideId}`)
    );

    const saveMutation = useMutation({
        mutationFn: () =>
            $updateSignageSlideshow({
                data: {
                    id: draft.id,
                    name: draft.name,
                    layout: draft.layout,
                    defaultDisplayDurationMs: draft.defaultDisplayDurationMs,
                    defaultGapDurationMs: draft.defaultGapDurationMs,
                    gapMode: draft.gapMode,
                    entries: draft.entries,
                    targetWallIds: draft.targetWallIds,
                    enabled: draft.enabled,
                    collaborators: draft.collaborators.filter(
                        ({ email }) => email.trim().length > 0
                    )
                }
            }),
        onSuccess: async () => {
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['signage', 'slideshows'] }),
                queryClient.invalidateQueries({
                    queryKey: ['signage', 'slideshows', initial.id]
                })
            ]);
            toast.success('Loop saved');
        },
        onError: (error: Error) => toast.error(error.message)
    });

    const deleteMutation = useMutation({
        mutationFn: () => $deleteSignageSlideshow({ data: { id: initial.id } }),
        onSuccess: async () => {
            await navigate({ to: '/admin/signage' });
            // Leave first, then drop the deleted loop's queries: refetching them would fail.
            queryClient.removeQueries({
                queryKey: signageSlideshowQueryOptions(initial.id).queryKey
            });
            await queryClient.invalidateQueries({
                queryKey: signageSlideshowsQueryOptions().queryKey,
                exact: true
            });
        },
        onError: (error: Error) => toast.error(error.message)
    });

    const addSlides = (projectId: string, slides: Array<{ id: string }>) => {
        setDraft((current) => ({
            ...current,
            entries: [
                ...current.entries,
                ...slides.map(({ id }): SignageSlideEntry => ({
                    id: crypto.randomUUID(),
                    projectId,
                    slideId: id
                }))
            ]
        }));
    };

    const updateDefaultSeconds = (
        key: 'defaultDisplayDurationMs' | 'defaultGapDurationMs',
        value: string,
        minimumMs: number
    ) => {
        const seconds = Number.parseFloat(value);
        setDraft((current) => ({
            ...current,
            [key]: Math.max(minimumMs, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1_000))
        }));
    };

    const runtime = runtimeQuery.data;
    const runtimeEntry = runtime?.currentEntryId
        ? statusByEntryId.get(runtime.currentEntryId)
        : undefined;
    const secondsToTransition = runtime?.nextTransitionAt
        ? Math.max(0, Math.ceil((runtime.nextTransitionAt - runtimeQuery.dataUpdatedAt) / 1_000))
        : null;

    return (
        <>
            <Button
                variant="ghost"
                className="self-start"
                render={<Link to="/admin/signage" />}
                nativeButton={false}
            >
                <ArrowLeftIcon /> Signage
            </Button>
            <PageHead
                title={draft.name || 'Untitled loop'}
                description={
                    <>
                        Owned by {initial.createdBy}.{' '}
                        {canEdit
                            ? 'Changes apply when you save.'
                            : 'You can see this loop but not change it.'}
                    </>
                }
                actions={
                    <>
                        <Button
                            variant="outline"
                            render={
                                <NewTabLink
                                    to="/quarry/signage/$slideshowId"
                                    params={{ slideshowId: initial.id }}
                                />
                            }
                            nativeButton={false}
                        >
                            <PencilSimpleIcon /> Edit in Studio
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={!canDelete || deleteMutation.isPending}
                            title={
                                canManage && initial.enabled ? 'Disable the loop first' : undefined
                            }
                            onClick={() => setDeleteConfirmOpen(true)}
                        >
                            <TrashIcon /> Delete
                        </Button>
                        <Button
                            disabled={!canEdit || saveMutation.isPending || !draft.name.trim()}
                            onClick={() => saveMutation.mutate()}
                        >
                            {saveMutation.isPending ? 'Saving…' : 'Save'}
                        </Button>
                    </>
                }
            />

            <section className="flex flex-col gap-4 rounded-box border border-line p-5">
                <h2 className="text-body font-semibold">Settings</h2>
                <div className="grid gap-3 md:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="slideshow-name">Name</Label>
                        <Input
                            id="slideshow-name"
                            value={draft.name}
                            disabled={!canEdit}
                            onChange={(event) =>
                                setDraft((current) => ({
                                    ...current,
                                    name: event.target.value
                                }))
                            }
                        />
                    </div>
                    <WallPresetPicker
                        idPrefix="slideshow-layout"
                        value={draft.layout}
                        disabled={!canEdit}
                        onChange={(layout) => {
                            if (!layout) return;
                            setDraft((current) => ({ ...current, layout }));
                        }}
                    />
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="display-duration">Default display (seconds)</Label>
                        <Input
                            id="display-duration"
                            type="number"
                            min={0.1}
                            step={0.1}
                            disabled={!canEdit}
                            value={draft.defaultDisplayDurationMs / 1_000}
                            onChange={(event) =>
                                updateDefaultSeconds(
                                    'defaultDisplayDurationMs',
                                    event.target.value,
                                    100
                                )
                            }
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="gap-duration">Default gap (seconds)</Label>
                        <Input
                            id="gap-duration"
                            type="number"
                            min={0}
                            step={0.1}
                            disabled={!canEdit}
                            value={draft.defaultGapDurationMs / 1_000}
                            onChange={(event) =>
                                updateDefaultSeconds('defaultGapDurationMs', event.target.value, 0)
                            }
                        />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="gap-mode">Gap mode</Label>
                        <select
                            id="gap-mode"
                            className={field + ' w-full disabled:opacity-45'}
                            value={draft.gapMode}
                            disabled={!canEdit}
                            onChange={(event) =>
                                setDraft((current) => ({
                                    ...current,
                                    gapMode: event.target.value === 'blank' ? 'blank' : 'hold'
                                }))
                            }
                        >
                            <option value="hold">Hold current slide</option>
                            <option value="blank">Black frame</option>
                        </select>
                    </div>
                </div>
            </section>

            <section className="flex flex-col gap-3 rounded-box border border-line p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h2 className="text-body font-semibold">Playback status</h2>
                        <p className="text-ui text-text-2">
                            Live from the server that runs the loop.
                        </p>
                    </div>
                    <Status
                        tone={runtime?.state === 'waiting' ? 'warn' : 'neutral'}
                        icon={
                            runtime?.state === 'waiting'
                                ? WarningCircleIcon
                                : runtime?.state === 'running'
                                  ? PlayIcon
                                  : undefined
                        }
                    >
                        {runtimeQuery.isLoading
                            ? 'Loading'
                            : runtime?.state === 'running'
                              ? runtime.phase === 'gap'
                                  ? 'Gap'
                                  : 'Playing'
                              : runtime?.state === 'waiting'
                                ? 'Waiting for a valid entry'
                                : runtime?.state === 'starting'
                                  ? 'Starting'
                                  : 'Disabled'}
                    </Status>
                </div>

                {runtime?.state === 'running' && (
                    <div className="rounded-ctl bg-hover p-3">
                        <div className="font-medium">
                            {runtimeEntry?.slideName ?? runtime.currentEntryId}
                        </div>
                        <div className="mt-1 text-ui text-text-2">
                            {runtimeEntry?.projectName}
                            {runtimeEntry?.stageName ? ` · ${runtimeEntry.stageName}` : ''}
                            {secondsToTransition !== null
                                ? ` · Next transition in ${secondsToTransition}s`
                                : ''}
                        </div>
                    </div>
                )}

                {runtimeQuery.isLoading ? (
                    <p className="text-ui text-text-2">Loading walls…</p>
                ) : runtime?.walls.length ? (
                    <div className="grid gap-2 md:grid-cols-2">
                        {runtime.walls.map((wall) => (
                            <div
                                key={wall.wallId}
                                className="flex items-center justify-between gap-3 rounded-ctl border border-line px-3 py-2"
                            >
                                <span className="font-mono text-ui">{wall.wallId}</span>
                                <Status
                                    tone={wall.lastBindError ? 'err' : 'neutral'}
                                    icon={wall.lastBindError ? WarningCircleIcon : undefined}
                                >
                                    {wall.lastBindError
                                        ? `Could not show the loop: ${wall.lastBindError}`
                                        : wall.suppressed
                                          ? 'Someone is presenting'
                                          : 'Playing the loop'}
                                </Status>
                            </div>
                        ))}
                    </div>
                ) : (
                    <p className="text-ui text-text-2">No target walls assigned.</p>
                )}
            </section>

            <section className="flex flex-col gap-3 rounded-box border border-line p-5">
                <div>
                    <h2 className="text-body font-semibold">Add slides</h2>
                    <p className="text-ui text-text-2">
                        Published slides made for this layout. Add a whole project or single slides.
                    </p>
                </div>
                {sourcesQuery.isLoading ? (
                    <p className="text-ui text-text-2">Loading sources…</p>
                ) : sourcesQuery.data?.length ? (
                    <div className="space-y-3">
                        {sourcesQuery.data.map((source) => (
                            <div
                                key={source.projectId}
                                className="rounded-ctl border border-line p-3"
                            >
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <div className="font-medium">{source.projectName}</div>
                                        <div className="text-ui text-text-2">
                                            {source.stageName}
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            disabled={!canEdit}
                                            onClick={() =>
                                                addSlides(source.projectId, source.slides)
                                            }
                                        >
                                            <PlusIcon /> Add all
                                        </Button>
                                    </div>
                                </div>
                                <div className="mt-2 flex flex-wrap gap-2">
                                    {source.slides.map((slide) => {
                                        const inLoop = slidesInLoop.has(
                                            `${source.projectId}:${slide.id}`
                                        );
                                        return (
                                            <Button
                                                key={slide.id}
                                                size="sm"
                                                variant={inLoop ? 'secondary' : 'ghost'}
                                                disabled={!canEdit}
                                                aria-label={
                                                    inLoop
                                                        ? `Add ${slide.name} again — already in the loop`
                                                        : `Add ${slide.name}`
                                                }
                                                onClick={() => addSlides(source.projectId, [slide])}
                                            >
                                                <PlusIcon /> {slide.name}
                                            </Button>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <p className="text-ui text-text-2">
                        No accessible published stage matches this layout.
                    </p>
                )}
            </section>

            <section className="flex flex-col gap-3 rounded-box border border-line p-5">
                <div>
                    <h2 className="text-body font-semibold">Playlist</h2>
                    <p className="text-ui text-text-2">
                        Drag to reorder. Times are in seconds and override the defaults.
                    </p>
                </div>
                {draft.entries.length === 0 ? (
                    <p className="text-ui text-text-2">
                        Import a project or add individual published slides.
                    </p>
                ) : (
                    <SignageEntryList
                        entries={draft.entries}
                        statuses={persistedStatus}
                        defaultDisplayDurationMs={draft.defaultDisplayDurationMs}
                        defaultGapDurationMs={draft.defaultGapDurationMs}
                        onChange={(entries) => setDraft((current) => ({ ...current, entries }))}
                        readOnly={!canEdit}
                    />
                )}
            </section>

            <section className="flex flex-col gap-3 rounded-box border border-line p-5">
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <h2 className="text-body font-semibold">Sharing</h2>
                        <p className="text-ui text-text-2">
                            {!canManage &&
                                'Only the loop’s creator and staff change who has access.'}
                        </p>
                    </div>
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={!canManage}
                        onClick={() =>
                            setDraft((current) => ({
                                ...current,
                                collaborators: [
                                    ...current.collaborators,
                                    { email: '', role: 'viewer' }
                                ]
                            }))
                        }
                    >
                        <UserPlusIcon /> Add collaborator
                    </Button>
                </div>
                {draft.collaborators.length === 0 ? (
                    <p className="text-ui text-text-2">No collaborators yet.</p>
                ) : (
                    <div className="flex flex-col gap-2">
                        {draft.collaborators.map((collaborator, index) => (
                            <div
                                key={`collaborator-${index}`}
                                className="grid gap-2 sm:grid-cols-[1fr_140px_auto]"
                            >
                                <Input
                                    type="email"
                                    aria-label={`Collaborator ${index + 1} email`}
                                    placeholder="person@example.com"
                                    value={collaborator.email}
                                    disabled={!canManage}
                                    onChange={(event) =>
                                        setDraft((current) => ({
                                            ...current,
                                            collaborators: current.collaborators.map(
                                                (candidate, candidateIndex) =>
                                                    candidateIndex === index
                                                        ? {
                                                              ...candidate,
                                                              email: event.target.value
                                                          }
                                                        : candidate
                                            )
                                        }))
                                    }
                                />
                                <select
                                    aria-label={`Collaborator ${index + 1} role`}
                                    className={field + ' disabled:opacity-45'}
                                    value={collaborator.role}
                                    disabled={!canManage}
                                    onChange={(event) =>
                                        setDraft((current) => ({
                                            ...current,
                                            collaborators: current.collaborators.map(
                                                (candidate, candidateIndex) =>
                                                    candidateIndex === index
                                                        ? {
                                                              ...candidate,
                                                              role:
                                                                  event.target.value === 'editor'
                                                                      ? 'editor'
                                                                      : 'viewer'
                                                          }
                                                        : candidate
                                            )
                                        }))
                                    }
                                >
                                    <option value="viewer">Viewer</option>
                                    <option value="editor">Editor</option>
                                </select>
                                <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    aria-label={`Remove collaborator ${index + 1}`}
                                    disabled={!canManage}
                                    onClick={() =>
                                        setDraft((current) => ({
                                            ...current,
                                            collaborators: current.collaborators.filter(
                                                (_, candidateIndex) => candidateIndex !== index
                                            )
                                        }))
                                    }
                                >
                                    <TrashIcon />
                                </Button>
                            </div>
                        ))}
                    </div>
                )}
            </section>

            {globalManager && (
                <section className="flex flex-col gap-3 rounded-box border border-line p-5">
                    <div>
                        <h2 className="text-body font-semibold">Walls</h2>
                        <p className="text-ui text-text-2">
                            A wall plays one enabled loop at a time.
                        </p>
                    </div>
                    {wallsQuery.data?.map((wall) => {
                        const template = wall.layoutTemplate;
                        const layoutMatches = template && stageLayoutsEqual(template, draft.layout);
                        return (
                            <label
                                key={wall.wallId}
                                className="flex min-h-10 flex-wrap items-center gap-3 rounded-ctl border border-line px-3 py-2"
                            >
                                <input
                                    type="checkbox"
                                    className="accent-accent"
                                    checked={draft.targetWallIds.includes(wall.wallId)}
                                    onChange={(event) =>
                                        setDraft((current) => ({
                                            ...current,
                                            targetWallIds: event.target.checked
                                                ? [...current.targetWallIds, wall.wallId]
                                                : current.targetWallIds.filter(
                                                      (wallId) => wallId !== wall.wallId
                                                  )
                                        }))
                                    }
                                />
                                <span>{wall.name || wall.wallId}</span>
                                <span className="font-mono text-ui text-text-2">{wall.wallId}</span>
                                <Badge
                                    variant={
                                        !template
                                            ? 'outline'
                                            : layoutMatches
                                              ? 'secondary'
                                              : 'destructive'
                                    }
                                >
                                    {!template
                                        ? 'No layout template'
                                        : layoutMatches
                                          ? 'Layout matches'
                                          : `${template.columns}×${template.rows} · ${template.screenWidth}×${template.screenHeight}px`}
                                </Badge>
                            </label>
                        );
                    })}
                    <label className="flex items-center gap-3 font-medium">
                        <Switch
                            checked={draft.enabled}
                            onCheckedChange={(enabled) =>
                                setDraft((current) => ({ ...current, enabled }))
                            }
                        />
                        Play this loop on its walls
                    </label>
                </section>
            )}

            <ConfirmDialog
                open={deleteConfirmOpen}
                onOpenChange={setDeleteConfirmOpen}
                danger
                title={`Delete “${initial.name}”?`}
                description="The loop and its playlist are deleted. This cannot be undone."
                confirmLabel="Delete loop"
                pendingLabel="Deleting…"
                pending={deleteMutation.isPending}
                onConfirm={() => deleteMutation.mutate()}
            />
        </>
    );
}
