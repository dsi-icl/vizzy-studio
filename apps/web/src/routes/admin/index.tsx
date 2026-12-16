import { ArrowUpRightIcon } from '@phosphor-icons/react';
import { Button } from '@repo/ui/components/button';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';

import { EmptyList, SkeletonRows } from '~/components/library/AdminFeedback';
import { useAdminState } from '~/components/library/AdminMemory';
import {
    Metric,
    Pages,
    RequestStatus,
    dateTime,
    pill,
    subtitle,
    tab
} from '~/components/library/Operations';
import { ResourceTable, SearchBox } from '~/components/ResourceTable';
import { type ReportOptions, reviewLabels } from '~/lib/projectLibrary';
import { useSubHeaderSlot } from '~/lib/subHeaderSlot';
import { $report, $history, $programHealth } from '~/server/operations.fns';

export const Route = createFileRoute('/admin/')({
    component: Overview,
    head: () => ({ meta: [{ title: 'Overview · Admin · Vizzy Studio' }] })
});
type Project = Awaited<ReturnType<typeof $report>>['rows'][number];
const flags = Object.keys(reviewLabels) as (keyof typeof reviewLabels)[];
function bytes(n: number) {
    if (n < 1024) return Math.round(n) + ' B';
    const power = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
    return (n / 1024 ** power).toFixed(1) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][power];
}
function Overview() {
    const { user } = Route.useRouteContext();
    const account = [user?.email, user?.role];
    const [section, setSection] = useAdminState<ReportOptions['section']>('overview:tab', 'health');
    const [group, setGroup] = useAdminState<ReportOptions['group']>('overview:group', 'project');
    const [page, move] = useAdminState('overview:page', 0);
    const [input, type] = useAdminState('overview:term', '');
    const [term] = useDebouncedValue(input, { wait: 200 });
    const options = {
        section,
        group,
        page: section === 'bulk history' ? 0 : page,
        term: term.slice(0, 200)
    };
    const report = useQuery({
        queryKey: ['governance', ...account, options],
        queryFn: () => $report({ data: options }),
        placeholderData: keepPreviousData
    });
    const health = useQuery({
        queryKey: ['program-health', ...account],
        queryFn: () => $programHealth(),
        refetchInterval: 30000,
        retry: false
    });
    const history = useQuery({
        queryKey: ['operations', ...account],
        queryFn: () => $history(),
        enabled: section === 'bulk history'
    });
    const slice = <T,>(items: T[]) => items.slice(page * 20, page * 20 + 20);
    const go = (value: ReportOptions['section']) => {
        setSection(value);
        move(0);
        type('');
        setGroup('project');
    };
    useSubHeaderSlot(
        <div className="flex flex-wrap items-center gap-3">
            <Link to="/admin/processing" className="text-xs font-medium hover:underline">
                Processing ↗
            </Link>
            <Button
                variant="outline"
                size="sm"
                onClick={() => {
                    void report.refetch();
                    if (section === 'bulk history') void history.refetch();
                }}
            >
                Refresh
            </Button>
            <Link
                to="/admin/projects"
                className="flex items-center gap-2 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground"
            >
                Open projects <ArrowUpRightIcon />
            </Link>
        </div>
    );
    if (!report.data)
        return (
            <RequestStatus
                loading={report.isPending}
                error={report.error}
                retry={() => void report.refetch()}
            />
        );
    const { summary, rows: list, groups: totals, more } = report.data;
    const storage = summary.bytes;
    return (
        <div className="space-y-5" aria-busy={report.isFetching}>
            {health.isError || health.data?.state === 'unavailable' ? (
                <div role="alert" className="rounded-lg border border-destructive p-4 text-sm">
                    <strong>
                        {health.isError
                            ? 'Cannot verify programmable services'
                            : 'Critical · Preview compiler unavailable'}
                    </strong>
                    <p>
                        New previews and programmable releases may fail on this server. Check{' '}
                        {health.data?.mode ?? 'the runtime'} and its logs. Existing slides can still
                        display.
                    </p>
                    {health.data?.mode === 'Development Docker' && (
                        <p>Start Docker and run bun run dev:setup to install the guest image.</p>
                    )}
                    <button className="underline" onClick={() => void health.refetch()}>
                        Check again
                    </button>
                </div>
            ) : (
                <div className="text-sm text-muted-foreground">
                    {health.data
                        ? 'Programmability · ' +
                          health.data.mode +
                          ' · ' +
                          health.data.state +
                          ' · ' +
                          health.data.free +
                          ' free slots'
                        : 'Checking programmability…'}
                </div>
            )}
            <RequestStatus
                loading={false}
                error={report.error}
                retry={() => void report.refetch()}
            />
            <div className="grid grid-cols-2 overflow-hidden rounded-xl border md:grid-cols-4 md:divide-x">
                <button className="hover:bg-muted/50" onClick={() => go('storage')}>
                    <Metric title="Active projects" value={summary.projects}>
                        {summary.checked} checked within your access
                    </Metric>
                </button>
                <button className="hover:bg-muted/50" onClick={() => go('storage')}>
                    <Metric title="Project storage" value={bytes(storage)}>
                        Original assets
                    </Metric>
                </button>
                <button className="hover:bg-muted/50" onClick={() => go('health')}>
                    <Metric title="Media issues" value={summary.media}>
                        Projects needing repair
                    </Metric>
                </button>
                <Link
                    className="hover:bg-muted/50"
                    to="/admin/projects"
                    search={{ review: 'inactive' }}
                >
                    <Metric title="Inactive projects" value={summary.counts.inactive}>
                        No changes in 180 days ↗
                    </Metric>
                </Link>
            </div>
            <div className="grid gap-5 lg:grid-cols-[225px_minmax(0,1fr)]">
                <aside className="rounded-xl border p-3 lg:self-start">
                    <h2 className="px-2 py-2 text-sm font-semibold">Review in Projects</h2>
                    {flags.map((key) => (
                        <Link
                            key={key}
                            to="/admin/projects"
                            search={{ review: key }}
                            className="flex items-center gap-2 rounded-md px-2 py-2.5 text-[13px] hover:bg-muted"
                        >
                            {reviewLabels[key]}
                            <span className="ml-auto font-mono text-xs text-muted-foreground">
                                {summary.counts[key]}
                            </span>
                        </Link>
                    ))}
                    <p className="mt-2 border-t border-dashed px-2 pt-3 text-xs leading-relaxed text-muted-foreground">
                        Open a list to check ownership, organise projects or preview an archive
                        action.
                    </p>
                </aside>
                <section className="min-w-0 space-y-4">
                    <div className="flex gap-5 overflow-x-auto border-b">
                        {(['health', 'storage', 'duplicates', 'bulk history'] as const).map((s) => (
                            <button
                                key={s}
                                className={tab}
                                aria-pressed={s === section}
                                onClick={() => go(s)}
                            >
                                {s}
                            </button>
                        ))}
                    </div>
                    {section === 'bulk history' ? (
                        <>
                            <RequestStatus
                                error={history.error}
                                loading={history.isPending}
                                retry={() => void history.refetch()}
                            />
                            {history.data && (
                                <>
                                    <p className={subtitle}>
                                        Latest 100 operations from the audit log. Preview runs are
                                        excluded.
                                    </p>
                                    <ResourceTable
                                        data={slice(history.data)}
                                        getId={(e) => e.id + e.who}
                                        empty={
                                            <EmptyList title="No bulk operations yet">
                                                Completed actions from Projects will appear here.
                                            </EmptyList>
                                        }
                                        columns={[
                                            {
                                                header: 'Operation',
                                                cell: ({ row: { original: e } }) => (
                                                    <span title={e.id} className="capitalize">
                                                        {e.action} {e.field}
                                                    </span>
                                                )
                                            },
                                            { header: 'By', accessorKey: 'who' },
                                            {
                                                header: 'When',
                                                cell: ({ row }) => dateTime(row.original.when)
                                            },
                                            {
                                                header: 'Applied',
                                                cell: ({ row: { original: e } }) =>
                                                    e.total - e.skipped
                                            },
                                            { header: 'Skipped', accessorKey: 'skipped' }
                                        ]}
                                    />
                                    <Pages
                                        page={page}
                                        change={move}
                                        more={history.data.length > (page + 1) * 20}
                                    />
                                </>
                            )}
                        </>
                    ) : (
                        <>
                            <div className="flex flex-wrap items-center gap-3">
                                <SearchBox
                                    placeholder="Search projects, owners or issues"
                                    value={input}
                                    onChange={(v) => {
                                        move(0);
                                        type(v);
                                    }}
                                />
                                {section === 'storage' && (
                                    <select
                                        aria-label="Group storage by"
                                        className="rounded-lg border bg-background p-2 text-xs"
                                        value={group}
                                        onChange={(e) => {
                                            move(0);
                                            setGroup(e.target.value as ReportOptions['group']);
                                        }}
                                    >
                                        <option value="project">By project</option>
                                        <option value="organisation">By organisation</option>
                                        <option value="owner">By owner</option>
                                    </select>
                                )}
                            </div>
                            <p className={subtitle}>
                                {section === 'storage'
                                    ? 'Recorded sizes exclude generated variants and tiles. Shared ownership splits bytes equally.'
                                    : section === 'duplicates'
                                      ? 'Matching codes indicate identical slide text or identical files up to 64 MiB. Search a code to compare the group.'
                                      : 'Media checks cover accessible slides and uploaded files. Review flags before acting.'}
                            </p>
                            {report.isPlaceholderData ? (
                                <SkeletonRows />
                            ) : group !== 'project' ? (
                                <ResourceTable
                                    data={totals}
                                    getId={(row) => row.label}
                                    empty={
                                        <EmptyList
                                            title="No matching owners or organisations"
                                            reset={() => go('storage')}
                                        >
                                            Try a different name or clear your search.
                                        </EmptyList>
                                    }
                                    columns={[
                                        {
                                            header: group === 'owner' ? 'Owner' : 'Organisation',
                                            accessorKey: 'label'
                                        },
                                        { header: 'Projects', accessorKey: 'projects' },
                                        {
                                            header: 'Storage',
                                            cell: ({ row }) => (
                                                <span className="font-mono">
                                                    {bytes(row.original.bytes)}
                                                </span>
                                            )
                                        },
                                        {
                                            header: 'Share',
                                            cell: ({ row }) => (
                                                <progress
                                                    aria-label="Storage share"
                                                    className="max-w-32 accent-foreground"
                                                    value={row.original.bytes}
                                                    max={storage || 1}
                                                />
                                            )
                                        }
                                    ]}
                                />
                            ) : (
                                <ResourceTable<Project>
                                    data={list}
                                    getId={(row) => row.id}
                                    empty={
                                        <EmptyList
                                            title={
                                                input
                                                    ? 'No projects match this search'
                                                    : section === 'health'
                                                      ? 'No projects flagged'
                                                      : section === 'duplicates'
                                                        ? 'No duplicate groups found'
                                                        : 'No active projects'
                                            }
                                            reset={input ? () => go(section) : undefined}
                                        >
                                            {input
                                                ? 'Try part of a name or an issue.'
                                                : section === 'storage'
                                                  ? 'New projects will appear here.'
                                                  : 'Check Processing to verify coverage or request a fresh inspection.'}
                                        </EmptyList>
                                    }
                                    columns={[
                                        {
                                            header: 'Project',
                                            cell: ({ row: { original: p } }) => (
                                                <div>
                                                    <Link
                                                        to="/admin/projects"
                                                        search={{ project: p.id }}
                                                        className="font-medium hover:underline"
                                                    >
                                                        {p.name} ↗
                                                    </Link>
                                                    <div className="mt-1 text-xs text-muted-foreground">
                                                        {p.organisation}
                                                    </div>
                                                </div>
                                            )
                                        },
                                        {
                                            header: 'Owners',
                                            cell: ({ row }) => row.original.owners.join(', ') || '—'
                                        },
                                        section === 'storage'
                                            ? { header: 'Assets', accessorKey: 'assets' }
                                            : {
                                                  header: 'Updated',
                                                  cell: ({ row }) => dateTime(row.original.updated)
                                              },
                                        {
                                            header:
                                                section === 'storage'
                                                    ? 'Storage'
                                                    : section === 'duplicates'
                                                      ? 'Matches'
                                                      : 'Review',
                                            cell: ({ row: { original: p } }) =>
                                                section === 'storage' ? (
                                                    <span className="font-mono">
                                                        {bytes(p.bytes)}
                                                    </span>
                                                ) : (
                                                    <div className="flex max-w-80 flex-wrap gap-1">
                                                        {section === 'duplicates'
                                                            ? p.duplicates.map((code) => (
                                                                  <button
                                                                      className={
                                                                          pill +
                                                                          ' font-mono hover:underline'
                                                                      }
                                                                      key={code}
                                                                      onClick={() => {
                                                                          move(0);
                                                                          type(code);
                                                                      }}
                                                                  >
                                                                      {code}
                                                                  </button>
                                                              ))
                                                            : p.flags.map((k) => (
                                                                  <span className={pill} key={k}>
                                                                      {reviewLabels[k]}
                                                                      {k === 'failed' ||
                                                                      k === 'missing'
                                                                          ? ' · ' + p[k]
                                                                          : ''}
                                                                  </span>
                                                              ))}
                                                        {p.details.length > 0 && (
                                                            <details className="w-full text-xs">
                                                                <summary className="cursor-pointer py-1 text-muted-foreground">
                                                                    Affected items
                                                                </summary>
                                                                <ul className="space-y-1 break-all">
                                                                    {p.details.map((detail, i) => (
                                                                        <li key={i}>{detail}</li>
                                                                    ))}
                                                                </ul>
                                                                {p.jobs.map((job) => (
                                                                    <Link
                                                                        className="mt-1 block underline"
                                                                        key={job}
                                                                        to="/admin/processing"
                                                                        search={{ job }}
                                                                    >
                                                                        Inspect job {job.slice(-8)}{' '}
                                                                        ↗
                                                                    </Link>
                                                                ))}
                                                                {p.details.length === 10 && (
                                                                    <p>Showing up to 10 items.</p>
                                                                )}
                                                            </details>
                                                        )}
                                                    </div>
                                                )
                                        }
                                    ]}
                                />
                            )}
                            <Pages page={page} change={move} more={more} />
                        </>
                    )}
                </section>
            </div>
        </div>
    );
}
