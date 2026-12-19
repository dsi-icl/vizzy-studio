import { CircleNotchIcon, GlobeXIcon } from '@phosphor-icons/react';
import { authQueryOptions } from '@repo/auth/tanstack/queries';
import { Button } from '@repo/ui/components/button';
import { ConfirmDialog } from '@repo/ui/components/confirm-dialog';
import { DateDisplay } from '@repo/ui/components/date-display';
import {
    Dialog,
    DialogBody,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@repo/ui/components/dialog';
import { EmptyState, ErrorNotice } from '@repo/ui/components/feedback';
import { cn } from '@repo/ui/lib/utils';
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';

import { canPublishProject } from '~/lib/authz';
import { formatLabel } from '~/lib/projectRole';
import { loadPublicationImpact } from '~/lib/publicationImpact';
import { publishStep, requiresPrograms } from '~/lib/releaseChecks';
import { useActingAs } from '~/lib/signOut';
import { releaseName, versionName, versionsOf, type Version } from '~/lib/versions';
import { workspace } from '~/lib/workspaceClient';
import {
    $publishCommit,
    $publishCustomRenderProject,
    $requestPublish
} from '~/server/projects.fns';
import { commitsQueryOptions, projectQueryOptions } from '~/server/projects.queries';

import { ReleaseReview } from './ReleaseReview';

/** Whether the signed-in person may publish now (publisher, not acting as someone else). */
export function useMayPublish() {
    const { data: user } = useSuspenseQuery(authQueryOptions());
    const acting = useActingAs().actingFor !== null;
    return canPublishProject(user) && !acting;
}

/**
 * Publish… from the Studio bar: choose the version the Gallery shows for one format (decisions 2,
 * 23, 41). Any saved version on any branch may be published; a working copy never is (decision
 * 91), so current edits are saved as a version first. Versions with programs, or whose branch has
 * pushed code, open the release review, which pins their code.
 */
export function PublishDialog({
    projectId,
    stageId,
    onClose
}: {
    projectId: string;
    stageId: string;
    onClose: () => void;
}) {
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const stage = project.stages.find((s) => s.id === stageId);
    const { data: commits } = useQuery({
        ...commitsQueryOptions(projectId, stageId),
        enabled: !project.customRenderUrl
    });
    const mayPublish = useMayPublish();
    const acting = useActingAs().actingFor !== null;
    const ask = useMutation({
        mutationFn: (version: string | null) =>
            $requestPublish({ data: { projectId, stageId, version } }),
        onSuccess: ({ asked }) => {
            toast.success(
                'Asked ' +
                    asked +
                    (asked === 1 ? ' person' : ' people') +
                    ' who may publish. They get an email.'
            );
            onClose();
        },
        onError: (e) => toast.error(e.message)
    });
    const [chosen, setChosen] = useState<string>();
    const [showAll, setShowAll] = useState(false);
    const [review, setReview] = useState<Version>();
    const [unpublishing, setUnpublishing] = useState(false);
    const publish = usePublish(projectId, stageId);
    const versions = commits && stage ? versionsOf(commits, stage) : [];
    const published = versions.find((v) => v.id === stage?.publishedCommitId);
    const candidates = versions.filter((v) => !v.working && v.id !== stage?.publishedCommitId);
    const shown = showAll ? candidates : candidates.slice(0, 6);
    const selected = candidates.find((v) => v.id === chosen) ?? candidates[0];
    const custom = !!project.customRenderUrl;
    // A version whose branch has pushed code is reviewed so the release pins that code: an
    // application project's screens and controller run from it even when no slide names a program.
    const branch = selected?.workspaceBranch
        ? projectId + ':' + selected.workspaceBranch
        : projectId;
    const code = useQuery({
        queryKey: ['workspace-tree', branch],
        queryFn: () => workspace<{ commit?: string | null }>(branch, 'tree'),
        enabled: !!selected && !selected.pinnedBuild && !requiresPrograms(selected.content),
        retry: false
    });
    if (!stage) return null;
    const step = selected
        ? publishStep(selected, { status: code.status, commit: code.data?.commit })
        : undefined;
    const reviewed = step === 'review';

    if (review)
        return (
            <ReleaseReview
                project={projectId}
                stage={stage}
                branch={review.workspaceBranch}
                commit={review.id}
                onClose={onClose}
            />
        );

    return (
        <>
            <Dialog open onOpenChange={(open) => !open && onClose()}>
                <DialogContent size="md">
                    <DialogHeader>
                        <DialogTitle>
                            Publish {stage.name}{' '}
                            <span className="font-mono text-text-2">
                                {formatLabel(stage.layout)}
                            </span>
                        </DialogTitle>
                    </DialogHeader>
                    <DialogBody>
                        <DialogDescription>
                            {custom
                                ? 'The Gallery opens this project’s own page on the wall.'
                                : 'Choose what the Gallery shows for this format. Walls showing it keep their release until their next session.'}
                        </DialogDescription>
                        <p className="flex items-center justify-between gap-3 rounded-ctl border border-line px-3 py-2">
                            <span>
                                {stage.publishedCommitId
                                    ? 'In the Gallery: ' +
                                      (custom || !published ? 'published' : releaseName(published))
                                    : 'Not in the Gallery yet'}
                            </span>
                            {stage.publishedCommitId && mayPublish && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setUnpublishing(true)}
                                >
                                    <GlobeXIcon /> Unpublish…
                                </Button>
                            )}
                        </p>
                        {!mayPublish && (
                            <p className="text-text-2">
                                {acting
                                    ? 'Stop acting as someone else to publish.'
                                    : 'Operators, administrators and trusted publishers publish releases. Choose a version and ask them to publish it.'}
                            </p>
                        )}
                        {!custom &&
                            (commits === undefined ? (
                                <p className="text-text-2">Loading versions…</p>
                            ) : candidates.length === 0 ? (
                                <EmptyState
                                    title="Nothing new to publish"
                                    body="Only saved versions are published. Save one in the editor first (⌘S)."
                                    bare
                                />
                            ) : (
                                <fieldset className="flex flex-col gap-1" disabled={acting}>
                                    <legend className="mb-1 font-medium">Version</legend>
                                    {shown.map((v) => (
                                        <label
                                            key={v.id}
                                            className={cn(
                                                'flex cursor-pointer items-start gap-3 rounded-ctl px-3 py-2 hover:bg-hover',
                                                selected?.id === v.id && 'bg-press'
                                            )}
                                        >
                                            <input
                                                type="radio"
                                                name="publish-version"
                                                className="mt-1 accent-(--accent)"
                                                checked={selected?.id === v.id}
                                                onChange={() => setChosen(v.id)}
                                            />
                                            <span className="min-w-0 flex-1">
                                                <span className="block font-medium">
                                                    {versionName(v)}
                                                    {v.number && v.branchName !== 'main' && (
                                                        <span className="font-normal text-text-2">
                                                            {' '}
                                                            · from{' '}
                                                            <span className="font-mono">
                                                                {v.branchName}
                                                            </span>
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="block truncate text-text-2">
                                                    {v.message}
                                                    {' · '}
                                                    <DateDisplay
                                                        value={v.updatedAt ?? v.createdAt}
                                                        fallback="-"
                                                    />
                                                </span>
                                            </span>
                                        </label>
                                    ))}
                                    {candidates.length > shown.length && (
                                        <Button
                                            variant="link"
                                            className="self-start"
                                            onClick={() => setShowAll(true)}
                                        >
                                            View all {candidates.length}
                                        </Button>
                                    )}
                                </fieldset>
                            ))}
                        {!custom && step === 'unchecked' && (
                            <ErrorNotice
                                title="Couldn't check this version's code. Try again."
                                onRetry={() => void code.refetch()}
                                retrying={code.isFetching}
                            />
                        )}
                    </DialogBody>
                    <DialogFooter>
                        <Button variant="outline" onClick={onClose}>
                            Cancel
                        </Button>
                        {!mayPublish && !acting ? (
                            <Button
                                disabled={ask.isPending || (!custom && !selected)}
                                onClick={() =>
                                    ask.mutate(custom || !selected ? null : versionName(selected))
                                }
                            >
                                {ask.isPending ? (
                                    <CircleNotchIcon className="animate-spin" />
                                ) : null}
                                Ask to publish
                            </Button>
                        ) : (
                            <Button
                                disabled={
                                    !mayPublish ||
                                    publish.isPending ||
                                    (custom
                                        ? !!stage.publishedCommitId
                                        : step !== 'review' && step !== 'publish')
                                }
                                onClick={() => {
                                    if (custom)
                                        return publish.mutate(
                                            {
                                                custom: true,
                                                primary: stage.id === project.defaultStageId
                                            },
                                            { onSuccess: onClose }
                                        );
                                    if (!selected || (step !== 'review' && step !== 'publish'))
                                        return;
                                    if (reviewed) return setReview(selected);
                                    publish.mutate(
                                        {
                                            commitId: selected.id,
                                            primary: stage.id === project.defaultStageId,
                                            expected: stage.publishedCommitId ?? null
                                        },
                                        { onSuccess: onClose }
                                    );
                                }}
                            >
                                {publish.isPending ? (
                                    <CircleNotchIcon className="animate-spin" />
                                ) : null}
                                {reviewed ? 'Review and publish…' : 'Publish'}
                            </Button>
                        )}
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            {publish.confirm}
            {unpublishing && (
                <UnpublishDialog
                    projectId={projectId}
                    stageId={stageId}
                    onClose={(done) => {
                        setUnpublishing(false);
                        if (done) onClose();
                    }}
                />
            )}
        </>
    );
}

type ImpactAsk = { lines: string[]; resolve: (ok: boolean) => void };

/** Publishes a version or a custom-render project, asking first when services or walls change. */
function usePublish(projectId: string, stageId: string) {
    const queryClient = useQueryClient();
    const [ask, setAsk] = useState<ImpactAsk>();
    const mutation = useMutation({
        mutationFn: async (
            input:
                | { custom: true; primary: boolean }
                | { commitId: string; primary: boolean; expected: string | null }
        ) => {
            // A custom-render project is published only when nothing is, so it expects none.
            const lines = await loadPublicationImpact(
                projectId,
                stageId,
                'publish',
                'custom' in input ? null : input.expected,
                input.primary
            );
            if (lines && !(await new Promise<boolean>((resolve) => setAsk({ lines, resolve }))))
                throw Object.assign(Error('cancelled'), { cancelled: true });
            if ('custom' in input)
                return $publishCustomRenderProject({ data: { projectId, stageId } });
            return $publishCommit({
                data: {
                    projectId,
                    stageId,
                    commitId: input.commitId,
                    expectedPublished: input.expected,
                    expectedPrimary: input.primary
                }
            });
        },
        onSuccess: () => {
            toast.success('Published. The Gallery shows it from the next session.');
            void queryClient.invalidateQueries({ queryKey: ['projects'] });
        },
        onError: (e) => {
            if (!(e as { cancelled?: boolean }).cancelled) toast.error(e.message);
        }
    });
    const confirm = ask ? (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) {
                    ask.resolve(false);
                    setAsk(undefined);
                }
            }}
            title="Publish this version?"
            description="What changes when it reaches the Gallery:"
            confirmLabel="Publish"
            onConfirm={() => {
                ask.resolve(true);
                setAsk(undefined);
            }}
        >
            <ImpactList lines={ask.lines} />
        </ConfirmDialog>
    ) : null;
    return Object.assign(mutation, { confirm });
}

export function ImpactList({ lines }: { lines: string[] }) {
    return (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-text-2">
            {lines.map((line) => (
                <li key={line}>{line}</li>
            ))}
        </ul>
    );
}

/**
 * Unpublish a format (VER-64): the confirmation names what leaves the Gallery and what changes for
 * services, scheduled tasks, walls and checkpoints (STU-P-104).
 */
export function UnpublishDialog({
    projectId,
    stageId,
    onClose
}: {
    projectId: string;
    stageId: string;
    onClose: (done: boolean) => void;
}) {
    const { data: project } = useSuspenseQuery(projectQueryOptions(projectId));
    const queryClient = useQueryClient();
    const stage = project.stages.find((s) => s.id === stageId);
    const primary = stageId === project.defaultStageId;
    const expected = stage?.publishedCommitId ?? null;
    const impact = useQuery({
        queryKey: ['publication-impact', projectId, stageId, 'unpublish', expected, primary],
        queryFn: () => loadPublicationImpact(projectId, stageId, 'unpublish', expected, primary),
        retry: false
    });
    const mutation = useMutation({
        mutationFn: () =>
            $publishCommit({
                data: {
                    projectId,
                    stageId,
                    commitId: null,
                    expectedPublished: expected,
                    expectedPrimary: primary
                }
            }),
        onSuccess: () => {
            toast.success(`${stage?.name ?? 'The format'} is unpublished`);
            void queryClient.invalidateQueries({ queryKey: ['projects'] });
            onClose(true);
        },
        onError: (e) => toast.error(e.message)
    });
    if (!stage) return null;
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose(false)}
            title={`Unpublish ${stage.name} ${formatLabel(stage.layout)}?`}
            description="It leaves the Gallery. Walls showing it finish their session, then go to their idle screen. The version is kept and can be published again."
            confirmLabel="Unpublish"
            pendingLabel="Unpublishing…"
            pending={mutation.isPending || impact.isPending}
            danger
            onConfirm={() => mutation.mutate()}
        >
            {impact.error ? (
                <p role="alert" className="text-err">
                    {impact.error.message}
                </p>
            ) : impact.data ? (
                <ImpactList lines={impact.data} />
            ) : null}
        </ConfirmDialog>
    );
}
