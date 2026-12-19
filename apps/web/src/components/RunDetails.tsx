import { ErrorNotice } from '@repo/ui/components/feedback';
import { Status } from '@repo/ui/components/status';
import type { ReactNode } from 'react';

import type { deployment } from '~/server/workspace/deployment';

/** What Run reads (S17, administrators only, decision 60). */
export type Report = Awaited<ReturnType<typeof deployment>>;
export type Run = Report['recent'][number];
export type Service = Report['services'][number];

export const time = (value: number | null | undefined) =>
    value ? new Date(value).toLocaleString() : '—';

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
    return (
        <div className="overflow-x-auto rounded-box border border-line">
            <table className="w-full text-left">
                <thead className="border-b border-line text-text-2">
                    <tr>
                        {head.map((h, i) => (
                            <th key={h || i} className="px-4 py-2.5 font-medium whitespace-nowrap">
                                {h}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody className="divide-y divide-line">{children}</tbody>
            </table>
        </div>
    );
}

const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);

/**
 * A service's owner node, generation, recoveries, pending commands, last checkpoint with its Git
 * source and contract, and the warm standby (prototype S17 service details).
 */
export function ServiceDetails({ service }: { service: Service }) {
    const run = service.run;
    return (
        <dl
            aria-label={'Details of ' + service.name}
            className="flex flex-wrap gap-x-6 gap-y-1 text-text-2 [&_dd]:inline [&_dt]:sr-only"
        >
            <div>
                <dt>Owner</dt>
                <dd>
                    {run?.active ? (
                        <>
                            On{' '}
                            <span className="font-mono">{run.workerNode || 'an unnamed node'}</span>
                        </>
                    ) : (
                        'No owner'
                    )}
                </dd>
            </div>
            <div>
                <dt>Generation</dt>
                <dd>Generation {run?.generation ?? 0}</dd>
            </div>
            <div>
                <dt>Recoveries</dt>
                <dd>{plural(run?.recoveries ?? 0, 'recovery', 'recoveries')}</dd>
            </div>
            <div>
                <dt>Pending</dt>
                <dd>{run?.pending ?? 0} pending</dd>
            </div>
            <div>
                <dt>Checkpoint</dt>
                <dd>
                    {run?.updated ? (
                        <>
                            Checkpoint {time(run.updated)} from{' '}
                            <span className="font-mono">
                                {run.source?.slice(0, 10) ?? 'unknown'}
                            </span>
                            , contract {service.version}
                        </>
                    ) : (
                        'No checkpoint yet'
                    )}
                </dd>
            </div>
            {service.warm && (
                <div>
                    <dt>Standby</dt>
                    <dd>
                        {service.standby ? (
                            <>
                                Warm standby on{' '}
                                <span className="font-mono">{service.standby.node}</span>,
                                checkpoint {service.standby.sequence}
                            </>
                        ) : (
                            'No recent standby acknowledgement'
                        )}
                    </dd>
                </div>
            )}
        </dl>
    );
}

function lease(r: Run) {
    if (r.status === 'cancelled') return <Status tone="warn">Stopped</Status>;
    if (r.active)
        return (
            <>
                Lease on <span className="font-mono">{r.workerNode || 'an unnamed node'}</span>{' '}
                until {time(r.expires)}
            </>
        );
    if (r.error) return <Status tone="err">Retry due {time(r.due)}</Status>;
    if (r.id.includes(':task:')) return 'Next due ' + time(r.due);
    return <span className="text-text-3">Inactive</span>;
}

/** The latest leases of services, tasks and wall code (prototype S17 Activity, "Leases"). */
export function Leases({ runs }: { runs: Run[] }) {
    if (!runs.length) return <p className="text-text-2">No leases recorded yet.</p>;
    return (
        <Table
            head={['Release and service', 'Lease', 'Last checkpoint', 'Resumes', 'Last failure']}
        >
            {runs.map((r) => (
                <tr key={r.id}>
                    <td className="px-4 py-3">
                        <span className="block font-mono break-all">{r.id}</span>
                        {r.source && (
                            <span className="text-text-2">
                                Git <span className="font-mono">{r.source.slice(0, 10)}</span> ·
                                generation {r.generation ?? 0}
                            </span>
                        )}
                    </td>
                    <td className="px-4 py-3 text-text-2">
                        {lease(r)}
                        {r.pending > 0 && <span className="block">{r.pending} pending</span>}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-text-2">
                        {time(r.updated)}
                        {r.durationMs !== null && ' · ' + r.durationMs + ' ms'}
                    </td>
                    <td className="px-4 py-3 text-text-2 tabular-nums">
                        {r.recoveries}
                        {r.resumed ? ' · ' + time(r.resumed) : ''}
                    </td>
                    <td className="max-w-72 px-4 py-3 text-text-2">
                        {r.lastFailure ? (
                            <span className="line-clamp-2 text-err" title={r.lastFailure}>
                                {r.lastFailure} · {time(r.failedAt)} ({r.failures} in all)
                            </span>
                        ) : (
                            '—'
                        )}
                    </td>
                </tr>
            ))}
        </Table>
    );
}

/**
 * A published revision's problem (S17). It names its release: with several problems, each notice
 * says which revision it is about.
 */
export function RevisionProblem({
    revision,
    className
}: {
    revision: { commit: string; problem: string | null };
    className?: string;
}) {
    return (
        <ErrorNotice
            className={className}
            title={revision.problem}
            body={
                <>
                    Release <span className="font-mono">{revision.commit.slice(-8)}</span>. Check
                    the published version’s code in Source, then publish it again from Versions.
                </>
            }
        />
    );
}
