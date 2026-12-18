import { ArrowClockwiseIcon, CpuIcon } from '@phosphor-icons/react';
import { hasPermission } from '@repo/db/permissions';
import { Button } from '@repo/ui/components/button';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';

import { Notice, EmptyList, ConfirmTask } from '~/components/library/AdminFeedback';
import { useAdminState } from '~/components/library/AdminMemory';
import {
    Metric,
    Pages,
    RequestStatus,
    dateTime,
    pill,
    subtitle
} from '~/components/library/Operations';
import { ResourceTable } from '~/components/ResourceTable';
import { libraryId } from '~/lib/projectLibrary';
import { useSubHeaderSlot } from '~/lib/subHeaderSlot';
import { $reencodeVideo, $processing, $retryJob, $refreshIndex } from '~/server/operations.fns';

export const Route = createFileRoute('/admin/processing')({
    validateSearch: (q: Record<string, unknown>): { job?: string } => ({
        job: libraryId.safeParse(q.job).data
    }),
    component: Processing,
    head: () => ({ meta: [{ title: 'Processing · Admin · Vizzy Studio' }] })
});
const names = {
    process_image_asset: 'Images',
    process_video_asset: 'Video',
    process_image_tiles: 'Deep Zoom',
    recognize_image_text: 'Image text'
};
type Job = Awaited<ReturnType<typeof $processing>>['jobs'][number];
function Processing() {
    const { job } = Route.useSearch();
    return <JobList key={job ?? 'all'} />;
}
function JobList() {
    const { user } = Route.useRouteContext();
    const { job } = Route.useSearch();
    const admin = hasPermission(user, 'processing.manage');
    const [state, setState] = useAdminState<Job['status'] | undefined>(
        'jobs:status:' + job,
        undefined
    );
    const [type, setType] = useAdminState<Job['type'] | undefined>('jobs:type:' + job, undefined);
    const [page, change] = useAdminState('jobs:page:' + job, 0);
    const [confirm, setConfirm] = useState<string>();
    const report = useQuery({
        queryKey: ['processing', user?.email, admin, job, state, type, page],
        queryFn: () => $processing({ data: { job, state, type, page } }),
        refetchInterval: 5000
    });
    const data = report.data;
    const c = data?.coverage;
    const encode = useMutation({
        mutationFn: (id: string) => $reencodeVideo({ data: id }),
        onSuccess: () => {
            void report.refetch();
        }
    });
    const action = useMutation({
        mutationFn: (id: string) => (id === 'refresh' ? $refreshIndex() : $retryJob({ data: id })),
        onSuccess: () => {
            void report.refetch();
        }
    });
    useSubHeaderSlot(
        <div className="flex flex-wrap items-center gap-3 text-xs">
            <Link className="hover:underline" to="/admin">
                Overview ↗
            </Link>
            {hasPermission(user, 'cluster.view') && (
                <Link className="hover:underline" to="/admin/capacity">
                    Statistics ↗
                </Link>
            )}
            <span className={subtitle}>Updates every 5s</span>
            {admin && (
                <Button
                    size="sm"
                    variant="outline"
                    disabled={action.isPending || c?.requested}
                    onClick={() => setConfirm('refresh')}
                >
                    <ArrowClockwiseIcon />
                    {c?.requested ? 'Check queued' : 'Check library'}
                </Button>
            )}
        </div>
    );
    if (!data || !c)
        return (
            <RequestStatus
                loading={report.isPending}
                error={report.error}
                retry={() => void report.refetch()}
            />
        );
    const waiting = data.jobs.some((j) => j.status === 'queued' && !j.available);
    return (
        <div className="space-y-5">
            {confirm && (
                <ConfirmTask
                    job={confirm}
                    close={() => setConfirm(undefined)}
                    submit={() => {
                        setConfirm(undefined);
                        if (confirm.startsWith('encode:')) encode.mutate(confirm.slice(7));
                        else action.mutate(confirm);
                    }}
                />
            )}
            {waiting ? (
                <Notice state="degraded">
                    Queued work is waiting for an eligible worker. Check the pool and shared
                    storage.
                </Notice>
            ) : !data.workers.some((w) => w.live) ? (
                <Notice state="degraded">No worker has checked in recently.</Notice>
            ) : null}
            {c.error ? (
                <Notice state="degraded">Library inspection failed. The worker will retry.</Notice>
            ) : c.checked && report.dataUpdatedAt - c.checked > 1200000 ? (
                <Notice state="delayed">Coverage is from the last successful check.</Notice>
            ) : null}
            <RequestStatus
                loading={false}
                error={report.error}
                retry={() => void report.refetch()}
            />
            {encode.isError && (
                <Notice state="error">
                    Re-encoding failed. Check the job list before retrying.
                </Notice>
            )}
            {encode.isSuccess && (
                <output className={subtitle}>
                    {encode.data === 'exists'
                        ? 'A job already exists for this encoding profile.'
                        : encode.data
                          ? 'Queued a separate library copy. Existing presentations keep the previous video.'
                          : 'Original unavailable. Upload the original file again from the asset library.'}
                </output>
            )}
            {action.isError && (
                <Notice state="error" retry={() => void report.refetch()}>
                    Action failed. Refresh job status before retrying.
                </Notice>
            )}
            {action.isSuccess && (
                <output className={subtitle}>
                    {action.variables === 'refresh'
                        ? 'Library check requested.'
                        : 'Job returned to the queue.'}
                </output>
            )}
            <div className="grid grid-cols-2 divide-x overflow-hidden rounded-xl border sm:grid-cols-5">
                {data.counts.map(({ status, count }) => (
                    <button
                        key={status}
                        onClick={() => {
                            change(0);
                            setState(state === status ? undefined : status);
                        }}
                        aria-pressed={state === status}
                        className="capitalize transition hover:bg-muted/40 aria-pressed:bg-muted"
                    >
                        <Metric title={status} value={count} />
                    </button>
                ))}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
                <section className="space-y-3 rounded-xl border p-4">
                    <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold">Search coverage</h2>
                        <span className={subtitle}>
                            {c.error
                                ? 'Check interrupted · retrying'
                                : c.checked
                                  ? dateTime(c.checked)
                                  : 'First check in progress'}
                        </span>
                    </div>
                    {(
                        [
                            ['Projects checked', c.done, c.total],
                            ['Images scanned', c.read, c.eligible]
                        ] as const
                    ).map(([title, n, max]) => (
                        <div className="space-y-1.5" key={title}>
                            <div className="flex justify-between text-xs">
                                <span>{title}</span>
                                <span className="font-mono">
                                    {n.toLocaleString()} / {max.toLocaleString()}
                                </span>
                            </div>
                            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                                <div
                                    className="h-full rounded-full bg-foreground"
                                    style={{
                                        width: (max ? Math.min((n / max) * 100, 100) : 0) + '%'
                                    }}
                                />
                            </div>
                        </div>
                    ))}
                    <p className={subtitle}>
                        {c.assets.toLocaleString()} assets · {c.empty} scans without text ·{' '}
                        {c.skipped} skipped after inspection
                    </p>
                </section>
                <section className="space-y-3 rounded-xl border p-4">
                    <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold">Workers</h2>
                        <span className={subtitle}>
                            {data.workers.filter((w) => w.live).length} online · Last 24 hours
                        </span>
                    </div>
                    <div className="max-h-32 space-y-3 overflow-auto">
                        {data.workers.length === 0 && (
                            <p className={subtitle}>No workers have checked in yet.</p>
                        )}
                        {data.workers.map((w) => (
                            <div className="flex items-center gap-2 text-xs" key={w.id}>
                                <CpuIcon size={17} />
                                <span className="font-medium">
                                    {w.kind === 'tiles' ? 'Deep Zoom' : 'Media & OCR'}
                                </span>
                                <span className="min-w-0 truncate font-mono text-muted-foreground">
                                    {w.name}
                                    {admin ? ' · ' + w.id.slice(0, 6) : ''}
                                </span>
                                <span
                                    className="ml-auto flex shrink-0 items-center gap-1.5"
                                    title={dateTime(w.seen)}
                                >
                                    <span
                                        className={
                                            'size-2 rounded-full ' +
                                            (w.live ? 'bg-emerald-500' : 'bg-amber-500')
                                        }
                                    />
                                    {w.live ? 'Online' : 'Offline'}
                                </span>
                            </div>
                        ))}
                    </div>
                </section>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-auto text-sm font-semibold">Job history</h2>
                {job && (
                    <Link className="text-xs underline" to="/admin/processing" search={{}}>
                        Show all jobs
                    </Link>
                )}
                {state && (
                    <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                            change(0);
                            setState(undefined);
                        }}
                    >
                        Clear {state} filter ×
                    </Button>
                )}
                <select
                    aria-label="Job type"
                    className="rounded-md border bg-background p-2 text-xs"
                    value={type ?? ''}
                    onChange={(e) => {
                        change(0);
                        setType((e.target.value as Job['type']) || undefined);
                    }}
                >
                    <option value="">All job types</option>
                    {Object.entries(names).map(([key, label]) => (
                        <option value={key} key={key}>
                            {label}
                        </option>
                    ))}
                </select>
            </div>
            <ResourceTable<Job>
                data={data.jobs}
                getId={(j) => j.id}
                empty={
                    <EmptyList
                        title={job ? 'Job unavailable' : 'No jobs to show'}
                        reset={
                            state || type || page
                                ? () => {
                                      setType(undefined);
                                      setState(undefined);
                                      change(0);
                                  }
                                : undefined
                        }
                    >
                        {job
                            ? 'Choose Show all jobs to return to the queue.'
                            : state || type
                              ? 'Clear filters to see the full queue.'
                              : 'New uploads and background scans appear here.'}
                    </EmptyList>
                }
                columns={[
                    {
                        header: 'Job',
                        cell: ({ row: { original: j } }) => (
                            <div>
                                <div className="font-medium">{names[j.type]}</div>
                                {j.videoName && (
                                    <div className="max-w-56 truncate text-xs" title={j.videoName}>
                                        {j.videoName}
                                    </div>
                                )}
                                <div className="font-mono text-[11px] text-muted-foreground">
                                    {j.id}
                                </div>
                            </div>
                        )
                    },
                    {
                        header: 'Status',
                        cell: ({ row: { original: j } }) => (
                            <span
                                className={
                                    pill +
                                    ' capitalize ' +
                                    (j.status === 'failed' || j.status === 'stalled'
                                        ? 'text-destructive'
                                        : j.status === 'running'
                                          ? 'text-blue-700 dark:text-blue-300'
                                          : '')
                                }
                            >
                                {j.status}
                            </span>
                        )
                    },
                    { header: 'Submitted', cell: ({ row }) => dateTime(row.original.created) },
                    {
                        header: 'Duration',
                        cell: ({ row: { original: j } }) =>
                            j.duration == null ? '—' : (j.duration / 1000).toFixed(1) + ' s'
                    },
                    {
                        header: 'Attempts',
                        cell: ({ row: { original: j } }) => j.attempts + ' / ' + j.max
                    },
                    {
                        header: 'Details',
                        cell: ({ row: { original: j } }) =>
                            !j.available && j.status === 'queued'
                                ? 'Waiting for an eligible worker'
                                : j.detail
                    },
                    {
                        id: 'retry',
                        header: '',
                        cell: ({ row: { original: j } }) =>
                            admin && j.reencode ? (
                                <Button
                                    variant="outline"
                                    size="xs"
                                    disabled={encode.isPending}
                                    onClick={() => setConfirm('encode:' + j.id)}
                                >
                                    Re-encode copy
                                </Button>
                            ) : (
                                admin &&
                                ['stalled', 'failed'].includes(j.status) && (
                                    <Button
                                        variant="outline"
                                        size="xs"
                                        disabled={action.isPending}
                                        onClick={() => setConfirm(j.id)}
                                    >
                                        Retry
                                    </Button>
                                )
                            )
                    }
                ]}
            />
            <Pages page={page} more={data.more} change={change} />
        </div>
    );
}
