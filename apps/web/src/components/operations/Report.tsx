import { WarningCircleIcon, WarningIcon } from '@phosphor-icons/react';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';

import { EmptyList, SkeletonRows } from '~/components/library/AdminFeedback';
import { useAdminState } from '~/components/library/AdminMemory';
import { FilterSelect, ResourceTable, SearchBox } from '~/components/ResourceTable';
import { type ReportOptions, reviewLabels } from '~/lib/projectLibrary';
import { $history, $report } from '~/server/operations.fns';

import { Pages, RequestStatus, bytes, chip, dateTime } from './parts';

type Section = Exclude<ReportOptions['section'], 'bulk history'>;
type Row = Awaited<ReturnType<typeof $report>>['rows'][number];

export const reportQuery = (account: unknown[], options: ReportOptions) => ({
    queryKey: ['governance', ...account, options],
    queryFn: () => $report({ data: options }),
    placeholderData: keepPreviousData
});

const intro: Record<Section, string> = {
    health: 'Projects with broken references, failed processing, no owner or no change in 180 days. Media checks cover accessible slides and uploaded files.',
    duplicates:
        'Projects that share slide text or files up to 64 MiB. Pick a code to see its group, then compare.',
    storage:
        'Original files only; generated variants and tiles are not counted. Shared ownership splits bytes equally.'
};

/** Health, duplicates or storage over every project the caller can open (20 a page). */
export function ProjectReport({ section, account }: { section: Section; account: unknown[] }) {
    const [group, setGroup] = useAdminState<ReportOptions['group']>(
        'report:' + section + ':group',
        'project'
    );
    const [page, move] = useAdminState('report:' + section + ':page', 0);
    const [input, type] = useAdminState('report:' + section + ':term', '');
    const [term] = useDebouncedValue(input, { wait: 200 });
    const report = useQuery(
        reportQuery(account, {
            section,
            group: section === 'storage' ? group : 'project',
            page,
            term: term.slice(0, 200)
        })
    );
    const search = (v: string) => {
        move(0);
        type(v);
    };
    const data = report.data;
    return (
        <div className="flex flex-col gap-4" aria-busy={report.isFetching}>
            <div className="flex flex-wrap items-center gap-3">
                <SearchBox
                    placeholder={
                        section === 'duplicates'
                            ? 'Search projects, owners or codes'
                            : 'Search projects, owners or issues'
                    }
                    value={input}
                    onChange={search}
                />
                {section === 'storage' && (
                    <FilterSelect
                        label="Group storage by"
                        all="By project"
                        value={group === 'project' ? '' : group}
                        options={[
                            ['organisation', 'By organisation'],
                            ['owner', 'By owner']
                        ]}
                        onChange={(v) => {
                            move(0);
                            setGroup((v || 'project') as ReportOptions['group']);
                        }}
                    />
                )}
            </div>
            <p className="text-ui text-text-2">{intro[section]}</p>
            <RequestStatus
                loading={report.isPending}
                error={report.error}
                retry={() => void report.refetch()}
            />
            {data &&
                (report.isPlaceholderData ? (
                    <SkeletonRows rows={4} />
                ) : section === 'storage' && group !== 'project' ? (
                    <ResourceTable
                        data={data.groups}
                        getId={(row) => row.label}
                        empty={
                            <EmptyList
                                title="No matching owners or organisations"
                                reset={input ? () => search('') : undefined}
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
                                    <span className="font-mono">{bytes(row.original.bytes)}</span>
                                )
                            },
                            {
                                header: 'Share',
                                cell: ({ row }) => (
                                    <Share part={row.original.bytes} whole={data.summary.bytes} />
                                )
                            }
                        ]}
                    />
                ) : (
                    <ResourceTable<Row>
                        data={data.rows}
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
                                reset={input ? () => search('') : undefined}
                            >
                                {input
                                    ? 'Try part of a name or an issue.'
                                    : section === 'storage'
                                      ? 'New projects will appear here.'
                                      : 'Check Processing to see what the last library check covered.'}
                            </EmptyList>
                        }
                        columns={[
                            {
                                header: 'Project',
                                cell: ({ row: { original: p } }) => (
                                    <div className="min-w-0">
                                        <Link
                                            to="/admin/projects"
                                            search={{ project: p.id }}
                                            className="font-medium hover:underline"
                                        >
                                            {p.name}
                                        </Link>
                                        <div className="text-ui text-text-2">{p.organisation}</div>
                                    </div>
                                )
                            },
                            {
                                header: 'Owners',
                                cell: ({ row }) => row.original.owners.join(', ') || 'Unassigned'
                            },
                            section === 'storage'
                                ? { header: 'Assets', accessorKey: 'assets' }
                                : {
                                      header: 'Updated',
                                      cell: ({ row }) => dateTime(row.original.updated)
                                  },
                            section === 'storage'
                                ? {
                                      header: 'Storage',
                                      cell: ({ row: { original: p } }) => (
                                          <span className="flex items-center gap-3">
                                              <span className="w-20 font-mono">
                                                  {bytes(p.bytes)}
                                              </span>
                                              <Share part={p.bytes} whole={data.summary.bytes} />
                                          </span>
                                      )
                                  }
                                : {
                                      header: section === 'duplicates' ? 'Matches' : 'Flags',
                                      cell: ({ row: { original: p } }) =>
                                          section === 'duplicates' ? (
                                              <div className="flex max-w-80 flex-wrap gap-1">
                                                  {p.duplicates.map((code) => (
                                                      <button
                                                          key={code}
                                                          className={
                                                              chip +
                                                              ' font-mono hover:border-line-3 hover:text-text'
                                                          }
                                                          onClick={() => search(code)}
                                                      >
                                                          {code}
                                                      </button>
                                                  ))}
                                              </div>
                                          ) : (
                                              <Flags row={p} />
                                          )
                                  }
                        ]}
                    />
                ))}
            {data && <Pages page={page} change={move} more={data.more} />}
        </div>
    );
}

function Share({ part, whole }: { part: number; whole: number }) {
    const share = whole ? Math.min(1, part / whole) : 0;
    return (
        <span
            role="meter"
            aria-label="Storage share"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
            className="block h-1.5 w-28 overflow-hidden rounded-full bg-line"
        >
            <span className="block h-full bg-text-2" style={{ width: share * 100 + '%' }} />
        </span>
    );
}

function Flags({ row: p }: { row: Row }) {
    return (
        <div className="flex max-w-96 flex-wrap gap-1">
            {p.flags.map((k) => (
                <span className={chip} key={k}>
                    {k === 'failed' || k === 'missing' ? (
                        <WarningCircleIcon className="size-3.5 text-err" />
                    ) : (
                        <WarningIcon className="size-3.5 text-warn" />
                    )}
                    {reviewLabels[k]}
                    {k === 'failed' || k === 'missing' ? (
                        <b className="font-mono font-medium">{p[k]}</b>
                    ) : null}
                </span>
            ))}
            {p.details.length > 0 && (
                <details className="w-full text-ui">
                    <summary className="cursor-pointer py-1 text-text-2">Affected items</summary>
                    <ul className="flex flex-col gap-1 font-mono break-all text-text-2">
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
                            Inspect job {job.slice(-8)}
                        </Link>
                    ))}
                    {p.details.length === 10 && <p className="text-text-3">Showing up to 10.</p>}
                </details>
            )}
        </div>
    );
}

/** Latest 100 bulk changes from the audit log; dry runs are not listed. */
export function BulkHistory({ account }: { account: unknown[] }) {
    const [page, move] = useAdminState('report:history:page', 0);
    const history = useQuery({
        queryKey: ['operations', ...account],
        queryFn: () => $history()
    });
    return (
        <div className="flex flex-col gap-4">
            <p className="text-ui text-text-2">
                Latest 100 bulk changes, newest first. Dry runs are not listed. Label and collection
                changes can be undone from the confirmation that follows them.
            </p>
            <RequestStatus
                error={history.error}
                loading={history.isPending}
                retry={() => void history.refetch()}
            />
            {history.data && (
                <>
                    <ResourceTable
                        data={history.data.slice(page * 20, page * 20 + 20)}
                        getId={(e) => e.id + e.who}
                        empty={
                            <EmptyList title="No bulk changes yet">
                                Changes applied to several projects at once appear here.
                            </EmptyList>
                        }
                        columns={[
                            {
                                header: 'Change',
                                cell: ({ row: { original: e } }) => (
                                    <span title={e.id} className="first-letter:uppercase">
                                        {e.action} {e.field}
                                    </span>
                                )
                            },
                            { header: 'By', accessorKey: 'who' },
                            { header: 'When', cell: ({ row }) => dateTime(row.original.when) },
                            {
                                header: 'Applied',
                                cell: ({ row: { original: e } }) => e.total - e.skipped
                            },
                            { header: 'Skipped', accessorKey: 'skipped' }
                        ]}
                    />
                    <Pages page={page} change={move} more={history.data.length > (page + 1) * 20} />
                </>
            )}
        </div>
    );
}
